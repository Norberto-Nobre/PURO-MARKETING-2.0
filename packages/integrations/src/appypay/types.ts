import { PaymentMethod, PaymentStatus } from '@pm2/contracts';

export interface CreateChargeInput {
  merchantTransactionId: string;
  amountMinor: number;
  currency: 'AOA';
  method: PaymentMethod;
  description: string;
  phoneNumber?: string;
}

export interface ChargeResult {
  providerChargeId?: string;
  merchantTransactionId: string;
  status: PaymentStatus;
  providerStatus?: string;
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
  /** Consulta servidor-servidor do estado oficial. */
  getCharge(ref: { providerChargeId?: string; merchantTransactionId: string }): Promise<ChargeResult>;
}

/** Normaliza o estado textual do fornecedor. Estados desconhecidos NUNCA creditam. */
export function normalizeProviderStatus(s: string | undefined | null): PaymentStatus {
  const v = (s ?? '').toString().trim().toLowerCase();
  if (['success', 'successful', 'paid', 'completed', 'confirmed', 'settled'].includes(v)) return 'SUCCEEDED';
  if (['pending', 'processing', 'waiting', 'created', 'inprogress', 'in_progress', 'awaiting'].includes(v))
    return 'PENDING';
  if (['failed', 'failure', 'rejected', 'declined', 'error', 'refused'].includes(v)) return 'FAILED';
  if (['expired', 'timeout', 'timedout'].includes(v)) return 'EXPIRED';
  if (['cancelled', 'canceled', 'voided'].includes(v)) return 'CANCELLED';
  return 'UNKNOWN';
}

/**
 * Identificador de transacção do comerciante: 15 caracteres alfanuméricos maiúsculos
 * (formato conservador; validar limite exacto na documentação contratual AppyPay).
 */
export function generateMerchantTransactionId(random: () => number = Math.random): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = 'PM';
  while (s.length < 15) s += chars[Math.floor(random() * chars.length)];
  return s;
}
