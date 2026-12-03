import { n } from '@pm2/database';

/** Representação pública de uma intenção de pagamento (sem telefone completo nem dados do fornecedor). */
export function serializeIntent(i: any) {
  if (!i) return null;
  return {
    id: i.id,
    status: i.status,
    method: i.method,
    amountMinor: n(i.amountMinor),
    purpose: i.purpose,
    environment: i.environment,
    reference: i.referenceNumber ? { entity: i.referenceEntity, number: i.referenceNumber } : null,
    expiresAt: i.expiresAt,
    phoneMasked: i.phoneMasked,
    createdAt: i.createdAt,
    confirmedAt: i.confirmedAt,
  };
}
