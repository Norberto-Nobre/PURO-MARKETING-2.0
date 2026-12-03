import {
  classifySettlement,
  computeSettlement,
  formatKz,
  RefundPolicy,
  refundPolicySchema,
  SettlementCaseLabels,
  TerminalKind,
} from '@pm2/contracts';
import { PrismaClient, Tx, n } from '@pm2/database';
import { audit, notify } from './audit';
import { DomainError } from './errors';
import { consume, consumedByRubric, refundConsumed, releaseRemaining } from './ledger';
import { getRefundPolicy } from './settings';

/**
 * Liquidação final das reservas de campanha (FIN-3).
 *
 * Garantias:
 *  - Uma liquidação por reserva (UNIQUE reservation_id); estado SETTLED é final.
 *  - Todos os movimentos são lançamentos do ledger com chaves de idempotência próprias
 *    (`consume:{res}:settlement`, `refund:{res}:settlement`, `release:{res}:settlement`).
 *  - Reserva e liquidação bloqueadas (SELECT … FOR UPDATE) durante a aplicação: execuções concorrentes
 *    produzem um único efeito.
 *  - Campanhas com objectos externos só são liquidadas depois de `settleAfter` E de uma leitura final do gasto
 *    externo (ver `runSettlement` em sync.ts). Nada é devolvido antes da reconciliação do gasto.
 */

export function terminalKindOf(status: string): TerminalKind | null {
  if (status === 'CONCLUIDA') return 'COMPLETED';
  if (status === 'CANCELADA') return 'CANCELLED';
  if (status === 'REJEITADA_EXTERNA' || status === 'REJEITADA_INTERNA') return 'REJECTED';
  return null;
}

/** Abre (ou devolve a existente) a liquidação pendente de cada reserva activa da campanha. */
export async function openSettlements(
  tx: Tx,
  p: {
    campaignId: string;
    terminal: TerminalKind;
    requiresExternalReconciliation: boolean;
    settleAfter: Date;
    technicalFailure?: boolean;
    requestedById?: string | null;
    reason?: string;
  },
) {
  const c = await tx.campaign.findUniqueOrThrow({ where: { id: p.campaignId } });
  const reservations = await tx.reservation.findMany({
    where: { campaignId: p.campaignId, status: 'ACTIVE' },
  });
  const out = [];
  for (const r of reservations) {
    const existing = await tx.campaignSettlement.findUnique({ where: { reservationId: r.id } });
    if (existing) {
      out.push(existing);
      continue;
    }
    out.push(
      await tx.campaignSettlement.create({
        data: {
          organizationId: c.organizationId,
          campaignId: c.id,
          reservationId: r.id,
          terminal: p.terminal,
          technicalFailure: !!p.technicalFailure,
          requiresExternalReconciliation: p.requiresExternalReconciliation,
          settleAfter: p.settleAfter,
          requestedById: p.requestedById ?? null,
          reason: p.reason?.slice(0, 500),
        },
      }),
    );
  }
  return out;
}

export interface ReconciledSpend {
  /** Gasto convertido para Kz (cêntimos) com a cotação registada na campanha. */
  aoa: number;
  /** Gasto na moeda da plataforma (unidades mínimas). */
  platform: number;
  currency: string | null;
}

/** Política contratada (congelada na reserva) ou, para reservas antigas, a política em vigor. */
async function contractedPolicy(tx: Tx, refundPolicy: unknown): Promise<RefundPolicy> {
  const parsed = refundPolicySchema.safeParse(refundPolicy);
  return parsed.success ? parsed.data : getRefundPolicy(tx);
}

/**
 * Aplica a liquidação de UMA reserva dentro de uma transacção. `spend` tem de ser o gasto já reconciliado
 * (ou zero para campanhas que nunca chegaram à plataforma).
 */
export async function applySettlement(
  tx: Tx,
  settlementId: string,
  spend: ReconciledSpend,
  opts: { now?: Date; actorId?: string } = {},
) {
  await tx.$queryRaw`SELECT id FROM campaign_settlements WHERE id = ${settlementId} FOR UPDATE`;
  const s = await tx.campaignSettlement.findUniqueOrThrow({ where: { id: settlementId } });
  if (s.status === 'SETTLED') return { duplicate: true as const, settlement: s };
  await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${s.reservationId} FOR UPDATE`;
  const res = await tx.reservation.findUniqueOrThrow({ where: { id: s.reservationId } });
  const version = await tx.campaignVersion.findUnique({ where: { id: res.campaignVersionId } });
  const rule = version?.feeRuleId ? await tx.feeRule.findUnique({ where: { id: version.feeRuleId } }) : null;
  const policy = await contractedPolicy(tx, res.refundPolicy);
  if (!Number.isSafeInteger(spend.aoa) || spend.aoa < 0)
    throw new DomainError('SPEND_INVALID', 'Gasto reconciliado inválido', 409);

  const settlementCase = classifySettlement({
    terminal: s.terminal as TerminalKind,
    reconciledSpendMinor: spend.aoa,
    technicalFailure: s.technicalFailure,
  });
  const amounts = computeSettlement({
    case: settlementCase,
    policy,
    mediaMinor: n(res.mediaMinor),
    feeMinor: n(res.feeMinor),
    taxMinor: n(res.taxMinor),
    reconciledSpendMinor: spend.aoa,
    taxRule: rule ? { taxBps: rule.taxBps, taxBase: rule.taxBase as 'FEE' | 'TOTAL' } : null,
  });

  // Diferença entre o que deve ficar cobrado e o que já foi consumido (ex.: taxa cobrada na activação).
  const cur = await consumedByRubric(tx, res.id);
  const d = {
    media: amounts.mediaChargeMinor - cur.media,
    fee: amounts.feeChargeMinor - cur.fee,
    tax: amounts.taxChargeMinor - cur.tax,
  };
  const label = SettlementCaseLabels[settlementCase];
  const pos = { m: Math.max(0, d.media), f: Math.max(0, d.fee), t: Math.max(0, d.tax) };
  if (pos.m + pos.f + pos.t > 0)
    await consume(tx, {
      reservationId: res.id,
      mediaMinor: pos.m,
      feeMinor: pos.f,
      taxMinor: pos.t,
      key: `consume:${res.id}:settlement`,
      description: `Liquidação final: ${label}`,
      createdById: opts.actorId,
    });
  const neg = { m: Math.max(0, -d.media), f: Math.max(0, -d.fee), t: Math.max(0, -d.tax) };
  const refunded = (
    await refundConsumed(tx, {
      reservationId: res.id,
      mediaMinor: neg.m,
      feeMinor: neg.f,
      taxMinor: neg.t,
      key: `refund:${res.id}:settlement`,
      description: `Devolução de taxa/imposto: ${label}`,
      createdById: opts.actorId,
    })
  ).refunded;
  const released = (
    await releaseRemaining(tx, {
      reservationId: res.id,
      key: `release:${res.id}:settlement`,
      reason: label,
      createdById: opts.actorId,
    })
  ).released;

  // Estado final coerente da reserva.
  const after = await tx.reservation.findUniqueOrThrow({ where: { id: res.id } });
  const netConsumed = n(after.consumedMinor) - n(after.refundedMinor);
  const returned = n(after.releasedMinor) + n(after.refundedMinor);
  if (n(after.consumedMinor) + n(after.releasedMinor) !== n(after.amountMinor))
    throw new DomainError('SETTLEMENT_INCOMPLETE', 'Reserva não ficou totalmente liquidada', 409);
  if (netConsumed + returned !== n(after.amountMinor) || returned !== amounts.refundMinor)
    throw new DomainError('SETTLEMENT_MISMATCH', 'Liquidação diverge do cálculo da política', 409);
  await tx.reservation.update({
    where: { id: res.id },
    data: { status: netConsumed === 0 ? 'RELEASED' : returned > 0 ? 'PARTIALLY_RELEASED' : 'CONSUMED' },
  });

  const now = opts.now ?? new Date();
  const settled = await tx.campaignSettlement.update({
    where: { id: s.id },
    data: {
      status: 'SETTLED',
      settlementCase,
      treatment: amounts.treatment,
      policy: policy as any,
      platformSpendMinor: BigInt(spend.platform),
      platformCurrency: spend.currency,
      reconciledSpendMinor: BigInt(spend.aoa),
      spendReconciledAt: now,
      mediaChargeMinor: BigInt(amounts.mediaChargeMinor),
      feeChargeMinor: BigInt(amounts.feeChargeMinor),
      taxChargeMinor: BigInt(amounts.taxChargeMinor),
      refundMinor: BigInt(amounts.refundMinor),
      overspendMinor: BigInt(amounts.overspendMinor),
      settledAt: now,
      lastError: null,
    },
  });
  await audit(tx, {
    actorType: opts.actorId ? 'ADMIN' : 'WORKER',
    actorUserId: opts.actorId,
    organizationId: res.organizationId,
    action: 'campaign.settled',
    targetType: 'campaign',
    targetId: res.campaignId,
    data: {
      settlementId: s.id,
      reservationId: res.id,
      spendAoa: spend.aoa,
      platformSpend: spend.platform,
      platformCurrency: spend.currency,
      ...amounts,
      refundedConsumed: refunded,
      released,
      policy,
    },
  });
  if (amounts.refundMinor > 0)
    await notify(tx, {
      organizationId: res.organizationId,
      type: 'wallet.released',
      title: 'Saldo devolvido',
      body: `${label}: ${formatKz(amounts.refundMinor)} voltaram ao seu saldo disponível.`,
      link: '/app/carteira',
    });
  if (amounts.overspendMinor > 0)
    await notify(tx, {
      audience: 'ADMIN',
      type: 'admin.settlement.overspend',
      title: 'Gasto acima do orçamento',
      body: `Campanha ${res.campaignId}: ${formatKz(amounts.overspendMinor)} acima do orçamento de mídia (não cobrado ao cliente).`,
      link: `/admin/campanhas/${res.campaignId}`,
    });
  return { duplicate: false as const, settlement: settled, amounts };
}

/** Liquidação imediata (campanhas que nunca chegaram à plataforma: gasto externo = 0 por construção). */
export async function settleWithoutExternal(
  tx: Tx,
  p: {
    campaignId: string;
    terminal: TerminalKind;
    technicalFailure?: boolean;
    actorId?: string;
    reason?: string;
    now?: Date;
  },
) {
  const now = p.now ?? new Date();
  const opened = await openSettlements(tx, {
    campaignId: p.campaignId,
    terminal: p.terminal,
    requiresExternalReconciliation: false,
    settleAfter: now,
    technicalFailure: p.technicalFailure,
    requestedById: p.actorId,
    reason: p.reason,
  });
  const results = [];
  for (const s of opened) {
    if (s.requiresExternalReconciliation)
      throw new DomainError('RECONCILIATION_REQUIRED', 'Esta liquidação exige reconciliação externa', 409);
    results.push(
      await applySettlement(tx, s.id, { aoa: 0, platform: 0, currency: null }, { now, actorId: p.actorId }),
    );
  }
  return results;
}

/** Liquidações pendentes de uma campanha (bloqueiam reenvio e duplicação de devoluções). */
export function pendingSettlementCount(db: PrismaClient | Tx, campaignId: string) {
  return db.campaignSettlement.count({ where: { campaignId, status: 'PENDING' } });
}
