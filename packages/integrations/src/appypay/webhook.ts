import { createHash, timingSafeEqual } from 'crypto';

/**
 * Notificações AppyPay: o conteúdo é tratado como NÃO CONFIÁVEL. Extraímos apenas identificadores e confirmamos
 * sempre o estado com uma consulta servidor-servidor antes de creditar.
 * Não é aplicado nenhum algoritmo de assinatura não documentado. APPYPAY_WEBHOOK_SECRET, se definido, é usado
 * apenas como token secreto no URL de callback configurado no portal (controlo próprio da PM2.0).
 */
export interface WebhookIdentifiers {
  providerChargeId?: string;
  merchantTransactionId?: string;
  reportedStatus?: string;
  dedupeKey: string;
}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= 128
    ? v
    : typeof v === 'number'
      ? String(v)
      : undefined;

export function extractWebhookIdentifiers(body: unknown, rawBody: Buffer | string): WebhookIdentifiers {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, any>;
  const inner = (b.data && typeof b.data === 'object' ? b.data : b) as Record<string, any>;
  const providerChargeId = str(inner.id) ?? str(inner.chargeId) ?? str(inner.transactionId);
  const merchantTransactionId = str(inner.merchantTransactionId) ?? str(inner.merchant_transaction_id);
  const rs = inner.responseStatus ?? inner.status;
  const reportedStatus = typeof rs === 'string' ? rs : str(rs?.status);
  const dedupeKey = createHash('sha256')
    .update(typeof rawBody === 'string' ? rawBody : rawBody)
    .digest('hex');
  return { providerChargeId, merchantTransactionId, reportedStatus, dedupeKey };
}

export function verifyCallbackToken(expected: string | undefined, provided: string | undefined): boolean {
  if (!expected) return true; // não configurado: sem controlo extra, a confirmação servidor-servidor continua obrigatória
  if (!provided) return false;
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(provided).digest();
  return timingSafeEqual(a, b);
}
