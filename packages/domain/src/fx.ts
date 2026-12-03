import { PrismaClient } from '@pm2/database';
import { audit } from './audit';

/** Fonte gravada nas cotações criadas a partir da configuração inicial. */
export const FX_CONFIG_SOURCE = 'config:META_EXCHANGE_RATE_AOA_PER_USD';
/** Validade de uma cotação de recurso criada a partir da configuração (renova-se apenas sem cotação válida). */
export const FX_CONFIG_VALIDITY_MS = 24 * 3600_000;

/** Converte "950.5" → 950_500_000 (AOA por 1 USD × 1e6) sem passar por vírgula flutuante. */
export function parseRateScaled(raw: string): bigint {
  const m = /^(\d{1,7})(?:\.(\d{1,6}))?$/.exec(raw.trim());
  if (!m) throw new Error('META_EXCHANGE_RATE_AOA_PER_USD deve ser um número positivo (ex.: 950.25)');
  const v = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
  if (v <= 0n) throw new Error('META_EXCHANGE_RATE_AOA_PER_USD deve ser maior que zero');
  return v;
}

/**
 * Cotação AOA/moeda da conta válida em `now`.
 * 1. Prevalece sempre a cotação registada pelo Financeiro (histórico versionado em fx_quotes).
 * 2. Só sem cotação válida, e apenas para USD, usa META_EXCHANGE_RATE_AOA_PER_USD como recurso controlado: grava
 *    uma NOVA cotação versionada (fonte "config:…", validade 24 h, auditada) — nunca altera cotações existentes nem
 *    reservas já feitas (as reservas são em AOA e a conversão fica ligada ao fxQuoteId usado na publicação).
 */
export async function resolveFxQuote(
  db: PrismaClient,
  currency: string,
  now: Date,
  configRate?: string,
): Promise<{ id: string; rateScaled: bigint; source: string } | null> {
  const fx = await db.fxQuote.findFirst({
    where: { currency, validFrom: { lte: now }, validUntil: { gt: now } },
    orderBy: { validFrom: 'desc' },
  });
  if (fx) return fx;
  if (currency !== 'USD' || !configRate) return null;
  const rateScaled = parseRateScaled(configRate);
  return db.$transaction(async (tx) => {
    const q = await tx.fxQuote.create({
      data: {
        currency: 'USD',
        rateScaled,
        source: FX_CONFIG_SOURCE,
        validFrom: now,
        validUntil: new Date(now.getTime() + FX_CONFIG_VALIDITY_MS),
      },
    });
    await audit(tx, {
      actorType: 'SYSTEM',
      action: 'fx.quote_from_config',
      targetType: 'fx_quote',
      targetId: q.id,
      data: { currency: 'USD', rateScaled: rateScaled.toString(), source: FX_CONFIG_SOURCE },
    });
    return q;
  });
}
