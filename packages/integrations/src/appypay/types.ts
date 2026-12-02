import { randomInt } from 'crypto';
import { PaymentMethod, PaymentStatus } from '@pm2/contracts';

export interface CreateChargeInput {
  merchantTransactionId: string;
  amountMinor: number;
  currency: 'AOA';
  method: PaymentMethod;
  description: string;
  /** GPO: telemóvel do pagador (9 dígitos). */
  phoneNumber?: string;
  /** REF: número de referência gerado pelo comerciante e data de vencimento ("AAAA-MM-DDTHH:mm:ss"). */
  reference?: { number: string; dueDate: string };
}

export interface ChargeResult {
  providerChargeId?: string;
  merchantTransactionId?: string;
  status: PaymentStatus;
  providerStatus?: string;
  providerCode?: number;
  amountMinor?: number;
  currency?: string;
  reference?: { entity?: string; number?: string; expiresAt?: Date };
  raw: unknown;
  httpStatus?: number;
}

export interface PaymentProvider {
  readonly name: 'APPYPAY' | 'FAKE';
  readonly environment: 'sandbox' | 'production' | 'fake';
  enabledMethods(): PaymentMethod[];
  createCharge(input: CreateChargeInput): Promise<ChargeResult>;
  /**
   * Consulta servidor-servidor do estado oficial. Só por ID da cobrança do fornecedor (`GET /v2.0/charges/{id}`,
   * documentado); a consulta por merchantTransactionId NÃO está documentada e não é usada.
   */
  getCharge(ref: { providerChargeId: string; merchantTransactionId: string }): Promise<ChargeResult>;
}

/** Normaliza estados textuais genéricos (usado pelo provedor FAKE). Desconhecido NUNCA credita. */
export function normalizeProviderStatus(s: string | undefined | null): PaymentStatus {
  const v = (s ?? '').toString().trim().toLowerCase();
  if (['succeeded', 'paid', 'completed', 'confirmed', 'settled'].includes(v)) return 'SUCCEEDED';
  if (['pending', 'processing', 'waiting', 'created', 'inprogress', 'in_progress', 'awaiting'].includes(v))
    return 'PENDING';
  if (['failed', 'failure', 'rejected', 'declined', 'error', 'refused'].includes(v)) return 'FAILED';
  if (['expired', 'timeout', 'timedout'].includes(v)) return 'EXPIRED';
  if (['cancelled', 'canceled', 'voided'].includes(v)) return 'CANCELLED';
  return 'UNKNOWN';
}

/**
 * Classifica `responseStatus` da AppyPay segundo a documentação oficial (suporte-appypay.freshdesk.com):
 *  - code 100 + successful=true → "Obrigado! O seu pagamento foi registado com Sucesso." → SUCCEEDED
 *  - code 101 + status "Success" → "The request has been accepted for processing." → PENDING (aceite ≠ pago)
 *  - successful=false → FAILED (ex.: EPMS_907 saldo insuficiente, timeout, rejeição no sandbox)
 * Qualquer outra combinação (incl. "Success" sem código) → UNKNOWN: nunca credita; segue para reconciliação.
 */
export function appyPayOutcome(rs: unknown): { status: PaymentStatus; code?: number; text?: string } {
  if (!rs || typeof rs !== 'object') return { status: 'UNKNOWN' };
  const r = rs as Record<string, unknown>;
  const code =
    typeof r.code === 'number' ? r.code : Number.isFinite(Number(r.code)) ? Number(r.code) : undefined;
  const text = typeof r.status === 'string' ? r.status : undefined;
  if (r.successful === true && code === 100) return { status: 'SUCCEEDED', code, text };
  if (code === 101) return { status: 'PENDING', code, text };
  if (r.successful === false) {
    const t = (text ?? '').toLowerCase();
    if (t.includes('expir')) return { status: 'EXPIRED', code, text };
    if (t.includes('cancel')) return { status: 'CANCELLED', code, text };
    return { status: 'FAILED', code, text };
  }
  return { status: 'UNKNOWN', code, text };
}

/** merchantTransactionId: obrigatório, único, "máx. 15 caracteres, apenas alfanumérico" (doc. oficial). */
export function generateMerchantTransactionId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = 'PM';
  while (s.length < 15) s += chars[randomInt(chars.length)];
  return s;
}

/** Número de referência REF gerado pelo comerciante (9 dígitos, como no exemplo oficial). */
export function generateReferenceNumber(): string {
  return String(randomInt(100_000_000, 1_000_000_000));
}

/** description: opcional, "sem caracteres especiais" (doc. oficial). */
export function sanitizeChargeDescription(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

/** Data/hora local de Luanda no formato do exemplo oficial ("2026-12-31T23:59:59"; fuso não especificado na doc.). */
export function luandaLocalDateTime(d: Date): string {
  return new Date(d.getTime() + 60 * 60_000).toISOString().slice(0, 19);
}
