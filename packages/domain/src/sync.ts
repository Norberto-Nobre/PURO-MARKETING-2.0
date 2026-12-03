import { AppConfig } from '@pm2/config';
import { CampaignStatus, convertFromAoa, platformUnitsToAoaMinor } from '@pm2/contracts';
import { PrismaClient, n } from '@pm2/database';
import { ExternalObjectRecord } from '@pm2/integrations';
import { audit, notify } from './audit';
import { transition } from './campaigns';
import { DomainError, notFound } from './errors';
import { consume } from './ledger';
import { AdapterFactory } from './publication';
import { getRefundPolicy } from './settings';
import { applySettlement, openSettlements, ReconciledSpend, terminalKindOf } from './settlement';

const SYNCABLE: CampaignStatus[] = ['EM_ANALISE_EXTERNA', 'AGENDADA', 'ACTIVA', 'PAUSADA'];
/** Pausa preventiva quando o gasto atinge esta fracção do orçamento de mídia (atrasos de reporte das plataformas). */
export const SPEND_GUARD_RATIO = 0.95;

async function objectsOf(
  db: PrismaClient,
  campaignId: string,
  versionId: string,
): Promise<ExternalObjectRecord[]> {
  const rows = await db.externalCampaignObject.findMany({
    where: { campaignId, campaignVersionId: versionId },
  });
  return rows.map((r) => ({
    objectType: r.objectType as ExternalObjectRecord['objectType'],
    externalId: r.externalId,
    idempotencyKey: r.idempotencyKey,
  }));
}

/** Converte gasto na moeda da plataforma para AOA usando a cotação registada na campanha. */
async function spendInAoa(
  db: PrismaClient,
  campaignId: string,
): Promise<{ aoa: number; platform: number; currency: string | null }> {
  const cp = await db.campaignPlatform.findFirst({ where: { campaignId } });
  const agg = await db.metricsDaily.aggregate({ where: { campaignId }, _sum: { spendMinor: true } });
  const platform = n(agg._sum.spendMinor);
  if (!cp || cp.platformCurrency === 'AOA' || !cp.platformCurrency)
    return { aoa: platform, platform, currency: cp?.platformCurrency ?? 'AOA' };
  const fx = cp.fxQuoteId ? await db.fxQuote.findUnique({ where: { id: cp.fxQuoteId } }) : null;
  if (!fx) throw new DomainError('FX_MISSING', 'Cotação da campanha em falta para reconciliação', 409);
  return {
    aoa: platformUnitsToAoaMinor(platform, n(fx.rateScaled), cp.platformCurrency),
    platform,
    currency: cp.platformCurrency,
  };
}

/** Importação idempotente de métricas diárias (upsert por fornecedor/objecto/data/janela). */
async function importInsights(
  db: PrismaClient,
  c: { id: string; organizationId: string; provider: string },
  adapter: ReturnType<AdapterFactory>,
  objects: ExternalObjectRecord[],
  since: string,
  until: string,
  now: Date,
) {
  const isMock = adapter.mode === 'mock';
  const rows = await adapter.fetchInsights(objects, since, until);
  for (const r of rows) {
    const date = new Date(r.date + 'T00:00:00Z');
    const data = {
      currency: r.currency,
      spendMinor: BigInt(r.spendMinor),
      impressions: BigInt(r.impressions),
      reach: BigInt(r.reach),
      clicks: BigInt(r.clicks),
      leads: r.leads,
      conversations: r.conversations,
      fetchedAt: now,
      isMock,
    };
    await db.metricsDaily.upsert({
      where: {
        provider_externalObjectId_date_attributionWindow: {
          provider: c.provider,
          externalObjectId: r.externalObjectId,
          date,
          attributionWindow: r.attributionWindow,
        },
      },
      update: data,
      create: {
        ...data,
        organizationId: c.organizationId,
        campaignId: c.id,
        provider: c.provider,
        externalObjectId: r.externalObjectId,
        date,
        attributionWindow: r.attributionWindow,
      },
    });
  }
  return rows.length;
}

export async function syncCampaign(
  d: { db: PrismaClient; adapters: AdapterFactory; config: AppConfig; now?: () => Date },
  campaignId: string,
) {
  const db = d.db;
  const now = d.now?.() ?? new Date();
  const c = await db.campaign.findUnique({ where: { id: campaignId } });
  if (!c || !SYNCABLE.includes(c.status as CampaignStatus) || !c.approvedVersionId) return { skipped: true };
  const adapter = d.adapters(c.provider);
  const objects = await objectsOf(db, c.id, c.approvedVersionId);
  if (!objects.length) return { skipped: true };
  const isMock = adapter.mode === 'mock';

  const st = await adapter.getStatus(objects);
  await db.campaignPlatform.updateMany({
    where: { campaignId: c.id },
    data: {
      externalStatus: st.effectiveStatus ?? st.normalized,
      externalReviewStatus: st.normalized,
      externalIssues: (st.reviewFeedback ?? st.issues ?? undefined) as any,
      lastSyncAt: now,
    },
  });
  const ad = objects.find((o) => o.objectType === 'AD');
  if (ad)
    await db.externalCampaignObject.updateMany({
      where: { idempotencyKey: ad.idempotencyKey },
      data: { effectiveStatus: st.effectiveStatus, reviewFeedback: (st.reviewFeedback as any) ?? undefined },
    });

  // Métricas: importação idempotente (upsert por fornecedor/objecto/data/janela).
  const since = (c.startsAt ?? c.createdAt).toISOString().slice(0, 10);
  const until = new Date(Math.min(now.getTime(), (c.endsAt ?? now).getTime())).toISOString().slice(0, 10);
  if (since <= until && c.status !== 'EM_ANALISE_EXTERNA')
    await importInsights(db, c, adapter, objects, since, until, now);

  const ended = c.endsAt && c.endsAt <= now;
  let target: CampaignStatus | null = null;
  let reason = '';
  if (st.normalized === 'REJECTED') {
    target = 'REJEITADA_EXTERNA';
    reason = 'Rejeitada pela plataforma';
  } else if (ended || st.normalized === 'COMPLETED') {
    target = 'CONCLUIDA';
    reason = 'Período terminado';
  } else if (st.normalized === 'ACTIVE' && c.status !== 'PAUSADA') {
    target = c.startsAt && c.startsAt > now ? 'AGENDADA' : 'ACTIVA';
  }

  // Guarda de orçamento: pausa preventiva perto do limite.
  const v = await db.campaignVersion.findUniqueOrThrow({ where: { id: c.approvedVersionId } });
  const spend = await spendInAoa(db, c.id);
  if (
    !target &&
    (c.status === 'ACTIVA' || c.status === 'AGENDADA') &&
    spend.aoa >= n(v.mediaMinor) * SPEND_GUARD_RATIO
  ) {
    await adapter.pause(objects);
    target = 'PAUSADA';
    reason = `Pausa preventiva: gasto ${spend.aoa} ≥ ${SPEND_GUARD_RATIO * 100}% do orçamento`;
  }

  if (target && target !== c.status) {
    const terminal =
      target === 'CONCLUIDA' ? 'COMPLETED' : target === 'REJEITADA_EXTERNA' ? 'REJECTED' : null;
    const policy = terminal ? await getRefundPolicy(db) : null;
    await db.$transaction(async (tx) => {
      await transition(tx, c.id, target!, 'WORKER', { reason: reason || st.effectiveStatus });
      // Estado terminal e liquidação pendente na MESMA transacção (nunca uma campanha terminada sem liquidação).
      // A liquidação é adiada: só depois do prazo de reporte e de uma leitura final do gasto externo.
      if (terminal && policy)
        await openSettlements(tx, {
          campaignId: c.id,
          terminal,
          requiresExternalReconciliation: true,
          settleAfter: new Date(now.getTime() + policy.settlementDelayHours * 3600_000),
          reason,
        });
      const titles: Partial<Record<CampaignStatus, string>> = {
        ACTIVA: 'Campanha activa',
        AGENDADA: 'Campanha agendada',
        REJEITADA_EXTERNA: 'Anúncio rejeitado pela plataforma',
        CONCLUIDA: 'Campanha concluída',
        PAUSADA: 'Campanha pausada',
      };
      await notify(tx, {
        organizationId: c.organizationId,
        type: `campaign.${target!.toLowerCase()}`,
        title: titles[target!] ?? target!,
        body: reason || 'Estado actualizado pela plataforma.',
        link: `/app/campanhas/${c.id}`,
      });
    });
  }
  return { status: target ?? c.status, external: st.normalized, spendAoa: spend.aoa, mock: isMock };
}

type SettlementDeps = { db: PrismaClient; adapters: AdapterFactory; now?: () => Date };
const SETTLEMENT_ALERT_ATTEMPTS = 5;

/**
 * Executa UMA liquidação pendente, se e só se estiver pronta:
 *  1. o prazo de reporte (`settleAfter`) já passou;
 *  2. (com objectos externos) a plataforma confirma que não há veiculação em curso — caso contrário reenvia a
 *     pausa e adia — e é feita uma leitura FINAL das métricas, importada antes de calcular o gasto;
 *  3. o gasto é convertido para Kz com a cotação registada na campanha.
 * Qualquer erro deixa a liquidação PENDENTE (sem movimentos) e regista a tentativa; nunca devolve "às cegas".
 */
export async function runSettlement(
  d: SettlementDeps,
  settlementId: string,
  actorId?: string,
): Promise<{ status: 'SETTLED' | 'WAITING' | 'BLOCKED' | 'ALREADY_SETTLED'; reason?: string }> {
  const db = d.db;
  const now = d.now?.() ?? new Date();
  const s = await db.campaignSettlement.findUniqueOrThrow({ where: { id: settlementId } });
  if (s.status === 'SETTLED') return { status: 'ALREADY_SETTLED' };
  if (s.settleAfter > now)
    return {
      status: 'WAITING',
      reason: `Aguarda o prazo de reporte da plataforma (até ${s.settleAfter.toISOString()})`,
    };
  const fail = async (reason: string) => {
    const u = await db.campaignSettlement.update({
      where: { id: s.id },
      data: { attempts: { increment: 1 }, lastError: reason.slice(0, 2000) },
    });
    if (u.attempts === SETTLEMENT_ALERT_ATTEMPTS)
      await db.$transaction((tx) =>
        notify(tx, {
          audience: 'ADMIN',
          type: 'admin.settlement.blocked',
          title: 'Liquidação bloqueada',
          body: `Campanha ${s.campaignId}: ${reason}`.slice(0, 500),
          link: `/admin/campanhas/${s.campaignId}`,
        }),
      );
    return reason;
  };

  let spend: ReconciledSpend = { aoa: 0, platform: 0, currency: null };
  if (s.requiresExternalReconciliation) {
    const c = await db.campaign.findUniqueOrThrow({ where: { id: s.campaignId } });
    const res = await db.reservation.findUniqueOrThrow({ where: { id: s.reservationId } });
    const objects = await objectsOf(db, c.id, res.campaignVersionId);
    if (objects.length) {
      try {
        const adapter = d.adapters(c.provider);
        const st = await adapter.getStatus(objects);
        if (st.normalized === 'ACTIVE' && s.terminal !== 'COMPLETED') {
          await adapter.pause(objects);
          return {
            status: 'WAITING',
            reason: await fail('A plataforma ainda reporta veiculação: pausa reenviada, liquidação adiada'),
          };
        }
        const since = (c.startsAt ?? c.createdAt).toISOString().slice(0, 10);
        const until = new Date(Math.min(now.getTime(), (c.endsAt ?? now).getTime()))
          .toISOString()
          .slice(0, 10);
        if (since <= until) await importInsights(db, c, adapter, objects, since, until, now);
        spend = await spendInAoa(db, c.id);
      } catch (e) {
        return {
          status: 'BLOCKED',
          reason: await fail(`Reconciliação do gasto externo falhou: ${(e as Error).message}`),
        };
      }
    }
  }
  const r = await db.$transaction((tx) => applySettlement(tx, s.id, spend, { now, actorId }));
  return { status: r.duplicate ? 'ALREADY_SETTLED' : 'SETTLED' };
}

/** Executa as liquidações pendentes cujo prazo já passou (worker, a cada 15 min). */
export async function settleDue(d: SettlementDeps, limit = 50) {
  const now = d.now?.() ?? new Date();
  const due = await d.db.campaignSettlement.findMany({
    where: { status: 'PENDING', settleAfter: { lte: now } },
    orderBy: { settleAfter: 'asc' },
    take: limit,
  });
  const out: { id: string; status: string; reason?: string }[] = [];
  for (const s of due) {
    try {
      out.push({ id: s.id, ...(await runSettlement(d, s.id)) });
    } catch (e) {
      out.push({ id: s.id, status: 'ERROR', reason: (e as Error).message });
    }
  }
  return out;
}

/**
 * Reconciliação final pedida pela administração: abre a liquidação (se ainda não existir) para campanhas
 * terminadas e tenta executá-la — sempre com as mesmas regras (prazo de reporte + leitura final do gasto).
 */
export async function reconcileCampaign(d: SettlementDeps, campaignId: string, actorId?: string) {
  const db = d.db;
  const now = d.now?.() ?? new Date();
  const c = await db.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  const terminal = terminalKindOf(c.status);
  if (!terminal)
    throw new DomainError(
      'INVALID_STATE',
      'Liquidação apenas para campanhas concluídas, canceladas ou rejeitadas (cancele primeiro uma campanha pausada)',
      409,
    );
  const hasExternal = (await db.externalCampaignObject.count({ where: { campaignId } })) > 0;
  const policy = await getRefundPolicy(db);
  await db.$transaction((tx) =>
    openSettlements(tx, {
      campaignId,
      terminal,
      requiresExternalReconciliation: hasExternal,
      settleAfter: hasExternal ? new Date(now.getTime() + policy.settlementDelayHours * 3600_000) : now,
      requestedById: actorId,
      reason: 'Reconciliação pedida pela administração',
    }),
  );
  const list = await db.campaignSettlement.findMany({ where: { campaignId } });
  const results = [];
  for (const s of list) results.push({ id: s.id, ...(await runSettlement(d, s.id, actorId)) });
  return { results };
}

/** Pausa por cliente ou admin: pausa os objectos externos e regista. */
export async function pauseCampaign(
  d: { db: PrismaClient; adapters: AdapterFactory },
  p: {
    campaignId: string;
    organizationId?: string;
    actor: 'CLIENT' | 'ADMIN';
    userId: string;
    reason: string;
  },
) {
  const c = await d.db.campaign.findFirst({
    where: { id: p.campaignId, ...(p.organizationId ? { organizationId: p.organizationId } : {}) },
  });
  if (!c) throw notFound('Campanha');
  if (!['ACTIVA', 'AGENDADA', 'EM_ANALISE_EXTERNA'].includes(c.status))
    throw new DomainError('INVALID_STATE', 'Só é possível pausar campanhas em veiculação ou análise', 409);
  const objects = await objectsOf(d.db, c.id, c.approvedVersionId!);
  await d.adapters(c.provider).pause(objects);
  await d.db.$transaction(async (tx) => {
    await transition(tx, c.id, 'PAUSADA', p.actor, { actorId: p.userId, reason: p.reason });
    await audit(tx, {
      actorType: p.actor === 'CLIENT' ? 'USER' : 'ADMIN',
      actorUserId: p.userId,
      organizationId: c.organizationId,
      action: 'campaign.pause',
      targetType: 'campaign',
      targetId: c.id,
      data: { reason: p.reason },
    });
  });
}

/** Admin retoma campanha pausada (sem alterações materiais) — revalida aprovação e kill switch. */
export async function resumeCampaign(
  d: { db: PrismaClient; adapters: AdapterFactory; config: AppConfig },
  p: { campaignId: string; adminId: string },
) {
  const c = await d.db.campaign.findUniqueOrThrow({ where: { id: p.campaignId } });
  if (c.status !== 'PAUSADA') throw new DomainError('INVALID_STATE', 'A campanha não está pausada', 409);
  const { publicationBlocked } = await import('./settings');
  if (await publicationBlocked(d.db, c.provider))
    throw new DomainError('KILL_SWITCH', 'Publicações bloqueadas pelo interruptor', 423);
  const approval = await d.db.approval.findFirst({
    where: {
      campaignId: c.id,
      campaignVersionId: c.approvedVersionId!,
      decision: 'APPROVED',
      invalidatedAt: null,
    },
  });
  if (!approval) throw new DomainError('NO_APPROVAL', 'Sem aprovação válida para a versão actual', 409);
  const adapter = d.adapters(c.provider);
  const { publicationAllowed } = await import('@pm2/config');
  if (adapter.mode === 'real' && !publicationAllowed(d.config, c.provider))
    throw new DomainError('PUBLICATION_DISABLED', 'Activação desligada por configuração', 423);
  if (c.endsAt && c.endsAt <= new Date())
    throw new DomainError('EXPIRED', 'Período terminado: crie nova campanha ou reagende', 409);
  const res = await d.db.reservation.findFirst({
    where: { campaignVersionId: c.approvedVersionId!, status: 'ACTIVE' },
  });
  const objects = await objectsOf(d.db, c.id, c.approvedVersionId!);
  await adapter.activate(objects);
  await d.db.$transaction(async (tx) => {
    await transition(tx, c.id, 'ACTIVA', 'WORKER', {
      actorId: p.adminId,
      reason: 'Retomada pela administração',
    });
    if (res)
      await consume(tx, {
        reservationId: res.id,
        mediaMinor: 0,
        feeMinor: n(res.feeMinor),
        taxMinor: n(res.taxMinor),
        key: `consume:${res.id}:fee`,
        description: 'Taxa de serviço PM2.0 (campanha enviada)',
      });
    await audit(tx, {
      actorType: 'ADMIN',
      actorUserId: p.adminId,
      organizationId: c.organizationId,
      action: 'campaign.resume',
      targetType: 'campaign',
      targetId: c.id,
    });
  });
}

/** Acção administrativa confirmada: pausar TODAS as campanhas em veiculação de um fornecedor (ou todos). */
export async function pauseAllRunning(
  d: { db: PrismaClient; adapters: AdapterFactory },
  p: { provider?: string; adminId: string; reason: string },
) {
  const list = await d.db.campaign.findMany({
    where: {
      status: { in: ['ACTIVA', 'AGENDADA', 'EM_ANALISE_EXTERNA'] },
      ...(p.provider ? { provider: p.provider } : {}),
    },
  });
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const c of list) {
    try {
      await pauseCampaign(d, { campaignId: c.id, actor: 'ADMIN', userId: p.adminId, reason: p.reason });
      results.push({ id: c.id, ok: true });
    } catch (e) {
      results.push({ id: c.id, ok: false, error: (e as Error).message });
    }
  }
  return results;
}

export { convertFromAoa };
