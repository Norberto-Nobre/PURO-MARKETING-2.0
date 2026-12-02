import { PrismaClient, Tx, n } from '@pm2/database';
import { DomainError } from './errors';
import { getRefundPolicy } from './settings';

/**
 * Ledger de dupla entrada com lançamentos imutáveis.
 * Convenção: amountMinor > 0 = débito; < 0 = crédito; a soma das linhas de cada lançamento é zero.
 * Contas do cliente (passivo): CLIENT_AVAILABLE, CLIENT_RESERVED. Saldo apresentado = −(soma das linhas).
 * Contas de sistema (scope SYSTEM): PAYMENT_CLEARING (activo), MEDIA_PAYABLE, FEE_REVENUE, TAX_PAYABLE, ADJUSTMENTS.
 * O cache em `wallets` é actualizado na mesma transacção e é reconciliável a partir do ledger.
 */
export const SYSTEM = 'SYSTEM';
export type AccountCode =
  | 'CLIENT_AVAILABLE'
  | 'CLIENT_RESERVED'
  | 'PAYMENT_CLEARING'
  | 'MEDIA_PAYABLE'
  | 'FEE_REVENUE'
  | 'TAX_PAYABLE'
  | 'ADJUSTMENTS';

export interface LineInput {
  scope: string;
  code: AccountCode;
  amountMinor: number;
}

async function account(tx: Tx, scopeKey: string, code: AccountCode, currency = 'AOA'): Promise<string> {
  const found = await tx.ledgerAccount.findUnique({
    where: { scopeKey_code_currency: { scopeKey, code, currency } },
  });
  if (found) return found.id;
  try {
    return (await tx.ledgerAccount.create({ data: { scopeKey, code, currency } })).id;
  } catch {
    return (
      await tx.ledgerAccount.findUniqueOrThrow({
        where: { scopeKey_code_currency: { scopeKey, code, currency } },
      })
    ).id;
  }
}

export interface PostEntryInput {
  organizationId?: string | null;
  type: 'TOPUP' | 'RESERVE' | 'CONSUME' | 'RELEASE' | 'REFUND' | 'ADJUSTMENT';
  idempotencyKey: string;
  description: string;
  referenceType?: string;
  referenceId?: string;
  createdById?: string | null;
  approvedById?: string | null;
  lines: LineInput[];
}

/** Cria um lançamento equilibrado. Idempotente: a mesma chave devolve o lançamento existente (duplicate=true). */
export async function postEntry(tx: Tx, e: PostEntryInput): Promise<{ id: string; duplicate: boolean }> {
  const existing = await tx.ledgerEntry.findUnique({ where: { idempotencyKey: e.idempotencyKey } });
  if (existing) return { id: existing.id, duplicate: true };
  const lines = e.lines.filter((l) => l.amountMinor !== 0);
  if (lines.length < 2)
    throw new DomainError('LEDGER_INVALID', 'Lançamento precisa de pelo menos duas linhas');
  if (lines.some((l) => !Number.isSafeInteger(l.amountMinor)))
    throw new DomainError('LEDGER_INVALID', 'Montante inválido');
  const sum = lines.reduce((s, l) => s + l.amountMinor, 0);
  if (sum !== 0) throw new DomainError('LEDGER_UNBALANCED', `Lançamento desequilibrado (${sum})`);
  const resolved = [];
  for (const l of lines)
    resolved.push({
      accountId: await account(tx, l.scope, l.code),
      amountMinor: BigInt(l.amountMinor),
      currency: 'AOA',
    });
  const entry = await tx.ledgerEntry.create({
    data: {
      organizationId: e.organizationId ?? null,
      type: e.type,
      idempotencyKey: e.idempotencyKey,
      description: e.description.slice(0, 300),
      referenceType: e.referenceType,
      referenceId: e.referenceId,
      createdById: e.createdById ?? null,
      approvedById: e.approvedById ?? null,
      lines: { create: resolved },
    },
  });
  return { id: entry.id, duplicate: false };
}

export async function ensureWallet(tx: Tx, organizationId: string) {
  const w = await tx.wallet.findUnique({ where: { organizationId } });
  if (w) return w;
  return tx.wallet.create({ data: { organizationId } });
}

/** Bloqueia a carteira (SELECT … FOR UPDATE) — serializa operações concorrentes da mesma organização. */
export async function lockWallet(
  tx: Tx,
  organizationId: string,
): Promise<{ id: string; available: number; reserved: number }> {
  await ensureWallet(tx, organizationId);
  const rows = await tx.$queryRaw<{ id: string; a: bigint; r: bigint }[]>`
    SELECT id, cached_available_minor AS a, cached_reserved_minor AS r FROM wallets WHERE organization_id = ${organizationId} FOR UPDATE`;
  const row = rows[0];
  return { id: row.id, available: n(row.a), reserved: n(row.r) };
}

async function bumpWallet(tx: Tx, organizationId: string, dAvail: number, dRes: number) {
  await tx.wallet.update({
    where: { organizationId },
    data: {
      cachedAvailableMinor: { increment: BigInt(dAvail) },
      cachedReservedMinor: { increment: BigInt(dRes) },
      version: { increment: 1 },
    },
  });
}

/** Crédito confirmado (pagamento verificado servidor-servidor). */
export async function creditTopup(
  tx: Tx,
  p: { organizationId: string; amountMinor: number; paymentIntentId: string; createdById?: string },
) {
  await lockWallet(tx, p.organizationId);
  const r = await postEntry(tx, {
    organizationId: p.organizationId,
    type: 'TOPUP',
    idempotencyKey: `payment:${p.paymentIntentId}`,
    description: 'Crédito de pagamento confirmado',
    referenceType: 'payment_intent',
    referenceId: p.paymentIntentId,
    createdById: p.createdById,
    lines: [
      { scope: SYSTEM, code: 'PAYMENT_CLEARING', amountMinor: p.amountMinor },
      { scope: p.organizationId, code: 'CLIENT_AVAILABLE', amountMinor: -p.amountMinor },
    ],
  });
  if (!r.duplicate) await bumpWallet(tx, p.organizationId, p.amountMinor, 0);
  return r;
}

export interface ReserveInput {
  organizationId: string;
  campaignId: string;
  campaignVersionId: string;
  amountMinor: number;
  mediaMinor: number;
  feeMinor: number;
  taxMinor: number;
  createdById?: string;
}

/** Reserva o total aprovado. Proíbe saldo negativo (verificação sob lock + CHECK na BD). */
export async function reserve(tx: Tx, r: ReserveInput) {
  const key = `reserve:${r.campaignVersionId}`;
  const prior = await tx.reservation.findUnique({ where: { idempotencyKey: key } });
  if (prior) return { reservation: prior, duplicate: true };
  const w = await lockWallet(tx, r.organizationId);
  if (w.available < r.amountMinor) {
    throw new DomainError('INSUFFICIENT_FUNDS', 'Saldo disponível insuficiente', 409, {
      available: w.available,
      required: r.amountMinor,
    });
  }
  const reservation = await tx.reservation.create({
    data: {
      organizationId: r.organizationId,
      campaignId: r.campaignId,
      campaignVersionId: r.campaignVersionId,
      amountMinor: BigInt(r.amountMinor),
      mediaMinor: BigInt(r.mediaMinor),
      feeMinor: BigInt(r.feeMinor),
      taxMinor: BigInt(r.taxMinor),
      // Condições contratadas: a política de devoluções em vigor no momento do pagamento fica congelada.
      refundPolicy: (await getRefundPolicy(tx)) as any,
      idempotencyKey: key,
    },
  });
  await postEntry(tx, {
    organizationId: r.organizationId,
    type: 'RESERVE',
    idempotencyKey: key,
    description: 'Reserva para campanha',
    referenceType: 'reservation',
    referenceId: reservation.id,
    createdById: r.createdById,
    lines: [
      { scope: r.organizationId, code: 'CLIENT_AVAILABLE', amountMinor: r.amountMinor },
      { scope: r.organizationId, code: 'CLIENT_RESERVED', amountMinor: -r.amountMinor },
    ],
  });
  await bumpWallet(tx, r.organizationId, -r.amountMinor, r.amountMinor);
  return { reservation, duplicate: false };
}

async function lockReservation(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${id} FOR UPDATE`;
  return tx.reservation.findUniqueOrThrow({ where: { id } });
}

/** Consome parte da reserva para mídia/taxa/imposto (receita PM2.0 separada do gasto de mídia). */
export async function consume(
  tx: Tx,
  p: {
    reservationId: string;
    mediaMinor: number;
    feeMinor: number;
    taxMinor: number;
    key: string;
    description: string;
    createdById?: string;
  },
) {
  const res = await lockReservation(tx, p.reservationId);
  const total = p.mediaMinor + p.feeMinor + p.taxMinor;
  if (total <= 0) return { duplicate: true };
  const remaining = n(res.amountMinor) - n(res.consumedMinor) - n(res.releasedMinor);
  const dup = await tx.ledgerEntry.findUnique({ where: { idempotencyKey: p.key } });
  if (dup) return { duplicate: true };
  if (total > remaining)
    throw new DomainError('RESERVATION_EXCEEDED', 'Consumo excede a reserva restante', 409);
  await lockWallet(tx, res.organizationId);
  await postEntry(tx, {
    organizationId: res.organizationId,
    type: 'CONSUME',
    idempotencyKey: p.key,
    description: p.description,
    referenceType: 'reservation',
    referenceId: res.id,
    createdById: p.createdById,
    lines: [
      { scope: res.organizationId, code: 'CLIENT_RESERVED', amountMinor: total },
      { scope: SYSTEM, code: 'MEDIA_PAYABLE', amountMinor: -p.mediaMinor },
      { scope: SYSTEM, code: 'FEE_REVENUE', amountMinor: -p.feeMinor },
      { scope: SYSTEM, code: 'TAX_PAYABLE', amountMinor: -p.taxMinor },
    ],
  });
  const consumed = n(res.consumedMinor) + total;
  await tx.reservation.update({
    where: { id: res.id },
    data: {
      consumedMinor: BigInt(consumed),
      status: consumed + n(res.releasedMinor) === n(res.amountMinor) ? 'CONSUMED' : 'ACTIVE',
    },
  });
  await bumpWallet(tx, res.organizationId, 0, -total);
  return { duplicate: false };
}

/** Liberta o remanescente da reserva para o saldo disponível. */
export async function releaseRemaining(
  tx: Tx,
  p: { reservationId: string; key: string; reason: string; createdById?: string },
) {
  const res = await lockReservation(tx, p.reservationId);
  const remaining = n(res.amountMinor) - n(res.consumedMinor) - n(res.releasedMinor);
  if (remaining <= 0) return { released: 0 };
  const dup = await tx.ledgerEntry.findUnique({ where: { idempotencyKey: p.key } });
  if (dup) return { released: 0 };
  await lockWallet(tx, res.organizationId);
  await postEntry(tx, {
    organizationId: res.organizationId,
    type: 'RELEASE',
    idempotencyKey: p.key,
    description: `Libertação de reserva: ${p.reason}`,
    referenceType: 'reservation',
    referenceId: res.id,
    createdById: p.createdById,
    lines: [
      { scope: res.organizationId, code: 'CLIENT_RESERVED', amountMinor: remaining },
      { scope: res.organizationId, code: 'CLIENT_AVAILABLE', amountMinor: -remaining },
    ],
  });
  await tx.reservation.update({
    where: { id: res.id },
    data: {
      releasedMinor: BigInt(n(res.releasedMinor) + remaining),
      status: n(res.consumedMinor) > 0 ? 'PARTIALLY_RELEASED' : 'RELEASED',
    },
  });
  await bumpWallet(tx, res.organizationId, remaining, -remaining);
  return { released: remaining };
}

/** Montantes já consumidos de uma reserva, por rubrica, líquidos de devoluções (derivados do ledger). */
export async function consumedByRubric(
  db: PrismaClient | Tx,
  reservationId: string,
): Promise<{ media: number; fee: number; tax: number }> {
  const rows = await db.$queryRaw<{ code: string; s: bigint | null }[]>`
    SELECT a.code AS code, SUM(l.amount_minor) AS s FROM ledger_lines l
    JOIN ledger_entries e ON e.id = l.entry_id JOIN ledger_accounts a ON a.id = l.account_id
    WHERE e.reference_type = 'reservation' AND e.reference_id = ${reservationId}
      AND a.code IN ('MEDIA_PAYABLE', 'FEE_REVENUE', 'TAX_PAYABLE')
    GROUP BY a.code`;
  const get = (c: string) => 0 - Number(rows.find((r) => r.code === c)?.s ?? 0) || 0;
  return { media: get('MEDIA_PAYABLE'), fee: get('FEE_REVENUE'), tax: get('TAX_PAYABLE') };
}

/**
 * Devolve ao saldo disponível valores JÁ consumidos de uma reserva (ex.: taxa cobrada na activação e não devida
 * segundo a política). Lançamento REFUND equilibrado, idempotente pela chave; nunca devolve mais do que o
 * consumido líquido de cada rubrica (verificado contra o ledger sob lock) nem do que o consumido da reserva (CHECK).
 */
export async function refundConsumed(
  tx: Tx,
  p: {
    reservationId: string;
    mediaMinor: number;
    feeMinor: number;
    taxMinor: number;
    key: string;
    description: string;
    createdById?: string;
  },
) {
  const res = await lockReservation(tx, p.reservationId);
  const total = p.mediaMinor + p.feeMinor + p.taxMinor;
  if (total <= 0) return { refunded: 0, duplicate: false };
  if ([p.mediaMinor, p.feeMinor, p.taxMinor].some((v) => !Number.isSafeInteger(v) || v < 0))
    throw new DomainError('LEDGER_INVALID', 'Montante de devolução inválido');
  const dup = await tx.ledgerEntry.findUnique({ where: { idempotencyKey: p.key } });
  if (dup) return { refunded: 0, duplicate: true };
  const cur = await consumedByRubric(tx, res.id);
  if (p.mediaMinor > cur.media || p.feeMinor > cur.fee || p.taxMinor > cur.tax)
    throw new DomainError('REFUND_EXCEEDED', 'Devolução excede o consumido da reserva', 409);
  await lockWallet(tx, res.organizationId);
  await postEntry(tx, {
    organizationId: res.organizationId,
    type: 'REFUND',
    idempotencyKey: p.key,
    description: p.description,
    referenceType: 'reservation',
    referenceId: res.id,
    createdById: p.createdById,
    lines: [
      { scope: SYSTEM, code: 'MEDIA_PAYABLE', amountMinor: p.mediaMinor },
      { scope: SYSTEM, code: 'FEE_REVENUE', amountMinor: p.feeMinor },
      { scope: SYSTEM, code: 'TAX_PAYABLE', amountMinor: p.taxMinor },
      { scope: res.organizationId, code: 'CLIENT_AVAILABLE', amountMinor: -total },
    ],
  });
  await tx.reservation.update({
    where: { id: res.id },
    data: { refundedMinor: BigInt(n(res.refundedMinor) + total) },
  });
  await bumpWallet(tx, res.organizationId, total, 0);
  return { refunded: total, duplicate: false };
}

/** Ajuste administrativo com motivo (nunca edição directa de saldo). Débitos não podem tornar o saldo negativo. */
export async function adjust(
  tx: Tx,
  p: {
    organizationId: string;
    amountMinor: number;
    reason: string;
    key: string;
    createdById: string;
    approvedById?: string;
  },
) {
  const w = await lockWallet(tx, p.organizationId);
  if (p.amountMinor < 0 && w.available + p.amountMinor < 0)
    throw new DomainError('INSUFFICIENT_FUNDS', 'Ajuste deixaria saldo negativo', 409);
  const r = await postEntry(tx, {
    organizationId: p.organizationId,
    type: 'ADJUSTMENT',
    idempotencyKey: p.key,
    description: `Ajuste: ${p.reason}`,
    referenceType: 'adjustment',
    createdById: p.createdById,
    approvedById: p.approvedById,
    lines: [
      { scope: SYSTEM, code: 'ADJUSTMENTS', amountMinor: p.amountMinor },
      { scope: p.organizationId, code: 'CLIENT_AVAILABLE', amountMinor: -p.amountMinor },
    ],
  });
  if (!r.duplicate) await bumpWallet(tx, p.organizationId, p.amountMinor, 0);
  return r;
}

/** Saldos derivados do ledger (fonte de verdade). */
export async function ledgerBalances(
  db: PrismaClient | Tx,
  organizationId: string,
): Promise<{ available: number; reserved: number }> {
  const rows = await db.$queryRaw<{ code: string; s: bigint | null }[]>`
    SELECT a.code AS code, SUM(l.amount_minor) AS s FROM ledger_lines l JOIN ledger_accounts a ON a.id = l.account_id
    WHERE a.scope_key = ${organizationId} GROUP BY a.code`;
  const get = (c: string) => 0 - Number(rows.find((r) => r.code === c)?.s ?? 0) || 0;
  return { available: get('CLIENT_AVAILABLE'), reserved: get('CLIENT_RESERVED') };
}

/** Compara cache vs ledger. Divergência é reportada (nunca corrigida silenciosamente). */
export async function reconcileWallet(db: PrismaClient, organizationId: string) {
  const w = await db.wallet.findUnique({ where: { organizationId } });
  const l = await ledgerBalances(db, organizationId);
  const cache = { available: n(w?.cachedAvailableMinor), reserved: n(w?.cachedReservedMinor) };
  return {
    organizationId,
    ledger: l,
    cache,
    drift: cache.available !== l.available || cache.reserved !== l.reserved,
  };
}

/** Verificação global: todos os lançamentos equilibrados. */
export async function unbalancedEntries(db: PrismaClient): Promise<string[]> {
  const rows = await db.$queryRaw<
    { entry_id: string }[]
  >`SELECT entry_id FROM ledger_lines GROUP BY entry_id HAVING SUM(amount_minor) <> 0`;
  return rows.map((r) => r.entry_id);
}
