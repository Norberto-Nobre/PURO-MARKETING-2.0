import { z } from 'zod';
import { createHash } from 'crypto';
import {
  Actor,
  CampaignDraft,
  CampaignStatus,
  EDITABLE_STATUSES,
  FeeRuleInput,
  Objective,
  Quote,
  assertTransition,
  campaignDraftSchema,
  computeQuote,
  isCompatible,
  luandaStartOfDayUtc,
  luandaEndExclusiveUtc,
  QuoteValidationError,
  todayInLuanda,
} from '@pm2/contracts';
import { PrismaClient, Tx, n } from '@pm2/database';
import { audit, enqueueOutbox, notify } from './audit';
import { buildAudiencePayload, TemplateData } from './audience';
import { effectiveTemplateSlug } from './business-association';
import { DomainError, notFound } from './errors';
import { lockWallet, releaseRemaining, reserve } from './ledger';
import { openSettlements, pendingSettlementCount, settleWithoutExternal } from './settlement';
import { getRefundPolicy } from './settings';

export async function transition(
  tx: Tx,
  campaignId: string,
  to: CampaignStatus,
  actor: Actor,
  p: { actorId?: string | null; reason?: string; expectFrom?: CampaignStatus[] } = {},
) {
  await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${campaignId} FOR UPDATE`;
  const c = await tx.campaign.findUnique({ where: { id: campaignId } });
  if (!c) throw notFound('Campanha');
  const from = c.status as CampaignStatus;
  if (p.expectFrom && !p.expectFrom.includes(from)) {
    throw new DomainError('INVALID_STATE', `Estado actual (${from}) não permite esta operação`, 409);
  }
  if (from === to) return c;
  try {
    assertTransition(from, to, actor);
  } catch (e) {
    throw new DomainError('INVALID_TRANSITION', (e as Error).message, 409);
  }
  const updated = await tx.campaign.update({ where: { id: campaignId }, data: { status: to } });
  await tx.campaignStatusHistory.create({
    data: {
      campaignId,
      fromStatus: from,
      toStatus: to,
      actorType: actor,
      actorId: p.actorId ?? null,
      reason: p.reason,
    },
  });
  return updated;
}

export async function activeFeeRule(db: PrismaClient | Tx): Promise<FeeRuleInput> {
  const r = await db.feeRule.findFirst({ where: { active: true }, orderBy: { version: 'desc' } });
  if (!r) throw new DomainError('FEE_RULE_MISSING', 'Regra de taxas não configurada pela administração', 503);
  return {
    id: r.id,
    version: r.version,
    feeBps: r.feeBps,
    fixedFeeMinor: n(r.fixedFeeMinor),
    taxBps: r.taxBps,
    taxBase: r.taxBase as 'FEE' | 'TOTAL',
    minDailyMinor: n(r.minDailyMinor),
    maxDailyMinor: n(r.maxDailyMinor),
    maxDays: r.maxDays,
  };
}

export async function quoteFor(
  db: PrismaClient | Tx,
  input: { dailyMinor: number; startDate: string; endDate: string },
): Promise<Quote & { illustrative: boolean }> {
  const rule = await activeFeeRule(db);
  const fr = await db.feeRule.findUnique({ where: { id: rule.id! } });
  try {
    return { ...computeQuote(input, rule), illustrative: !!fr?.illustrative };
  } catch (e) {
    if (e instanceof QuoteValidationError)
      throw new DomainError('QUOTE_INVALID', e.message, 422, { field: e.field });
    throw e;
  }
}

function hashContent(d: unknown): string {
  return createHash('sha256').update(JSON.stringify(d)).digest('hex');
}

/** Campos que, se alterados, exigem nova revisão (material). */
const MATERIAL_FIELDS: (keyof CampaignDraft)[] = [
  'primaryText',
  'headline',
  'callToAction',
  'destination',
  'destinationUrl',
  'whatsappNumber',
  'creativeId',
  'existingPostId',
  'objective',
  'format',
  'pageAssetId',
  'dailyMinor',
  'startDate',
  'endDate',
];

export function materialDiff(a: Partial<CampaignDraft>, b: Partial<CampaignDraft>): string[] {
  return MATERIAL_FIELDS.filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));
}

/** A Página escolhida tem de pertencer à própria organização e estar autorizada (isolamento entre empresas). */
async function assertOwnPage(tx: Tx, organizationId: string, pageAssetId?: string | null) {
  if (!pageAssetId) return;
  const ok = await tx.platformAsset.findFirst({
    where: { id: pageAssetId, organizationId, type: 'FB_PAGE', status: 'AUTHORIZED' },
    select: { id: true },
  });
  if (!ok)
    throw new DomainError(
      'PAGE_NOT_AUTHORIZED',
      'A Página escolhida não está autorizada nesta empresa. Ligue a conta e escolha uma Página desta empresa.',
      422,
    );
}

export async function createDraft(
  db: PrismaClient,
  p: { organizationId: string; userId: string; draft: CampaignDraft },
) {
  const draft = campaignDraftSchema.parse(p.draft);
  return db.$transaction(async (tx) => {
    await assertOwnPage(tx, p.organizationId, draft.pageAssetId);
    const c = await tx.campaign.create({
      data: {
        organizationId: p.organizationId,
        name: draft.name ?? 'Nova campanha',
        provider: draft.provider ?? 'META',
        createdById: p.userId,
      },
    });
    const v = await tx.campaignVersion.create({
      data: {
        campaignId: c.id,
        version: 1,
        data: draft as any,
        contentHash: hashContent(draft),
        createdById: p.userId,
      },
    });
    await tx.campaign.update({ where: { id: c.id }, data: { currentVersionId: v.id } });
    await tx.campaignStatusHistory.create({
      data: { campaignId: c.id, toStatus: 'RASCUNHO', actorType: 'CLIENT', actorId: p.userId },
    });
    return { ...c, currentVersionId: v.id };
  });
}

/** Autosave do rascunho: actualiza a versão corrente não submetida (ou cria nova se a corrente já foi submetida). */
export async function updateDraft(
  db: PrismaClient,
  p: { organizationId: string; campaignId: string; userId: string; patch: Partial<CampaignDraft> },
) {
  const patch = campaignDraftSchema.partial().parse(p.patch);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${p.campaignId} FOR UPDATE`;
    const c = await tx.campaign.findFirst({
      where: { id: p.campaignId, organizationId: p.organizationId, deletedAt: null },
    });
    if (!c) throw notFound('Campanha');
    if (!EDITABLE_STATUSES.includes(c.status as CampaignStatus)) {
      throw new DomainError(
        'NOT_EDITABLE',
        'Esta campanha já foi enviada. Alterações exigem nova revisão — duplique ou solicite alteração.',
        409,
      );
    }
    const cur = await tx.campaignVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
    // Só valida quando a Página muda (uma Página entretanto revogada é tratada na publicação, sem bloquear o autosave).
    if ('pageAssetId' in patch && patch.pageAssetId !== (cur.data as CampaignDraft).pageAssetId)
      await assertOwnPage(tx, p.organizationId, patch.pageAssetId);
    const merged = { ...(cur.data as CampaignDraft), ...patch };
    const frozen = c.submittedVersionId === cur.id || c.approvedVersionId === cur.id;
    if (frozen) {
      const last = await tx.campaignVersion.findFirst({
        where: { campaignId: c.id },
        orderBy: { version: 'desc' },
      });
      const v = await tx.campaignVersion.create({
        data: {
          campaignId: c.id,
          version: (last?.version ?? 0) + 1,
          data: merged as any,
          contentHash: hashContent(merged),
          createdById: p.userId,
        },
      });
      await tx.campaign.update({
        where: { id: c.id },
        data: { currentVersionId: v.id, name: merged.name ?? c.name },
      });
    } else {
      await tx.campaignVersion.update({
        where: { id: cur.id },
        data: { data: merged as any, contentHash: hashContent(merged) },
      });
      if (merged.name && merged.name !== c.name)
        await tx.campaign.update({ where: { id: c.id }, data: { name: merged.name } });
    }
    return merged;
  });
}

const submitDraftSchema = campaignDraftSchema.required({
  name: true,
  objective: true,
  format: true,
  creativeSource: true,
  primaryText: true,
  destination: true,
  startMode: true,
  startDate: true,
  endDate: true,
  scheduleMode: true,
  dailyMinor: true,
});

export function validateForSubmit(d: CampaignDraft): CampaignDraft {
  const r = submitDraftSchema.safeParse(d);
  if (!r.success)
    throw new DomainError(
      'DRAFT_INCOMPLETE',
      'Campanha incompleta',
      422,
      z.flattenError(r.error).fieldErrors,
    );
  const v = r.data;
  if (!isCompatible(v.provider ?? 'META', v.objective as Objective, v.destination!, v.format!)) {
    throw new DomainError(
      'INCOMPATIBLE',
      'Combinação de objectivo, destino e formato não suportada pela plataforma',
      422,
    );
  }
  if (v.destination === 'WEBSITE' && !v.destinationUrl)
    throw new DomainError('DRAFT_INCOMPLETE', 'Indique o website de destino', 422);
  if (v.destination === 'WHATSAPP' && !v.whatsappNumber)
    throw new DomainError('DRAFT_INCOMPLETE', 'Indique o WhatsApp do negócio', 422);
  if (v.format === 'EXISTING_POST' ? !v.existingPostId : !v.creativeId)
    throw new DomainError('DRAFT_INCOMPLETE', 'Escolha o criativo ou a publicação', 422);
  if (v.scheduleMode && v.scheduleMode !== 'AUTO')
    throw new DomainError(
      'SCHEDULE_UNAVAILABLE',
      'Nesta versão apenas o horário automático está disponível',
      422,
    );
  if (v.destinationUrl && !/^https:\/\//.test(v.destinationUrl))
    throw new DomainError('DRAFT_INCOMPLETE', 'O website deve usar https://', 422);
  return v;
}

export interface SubmitResult {
  campaignId: string;
  versionId: string;
  status: CampaignStatus;
  quote: Quote;
  paymentIntentId?: string;
  amountDueMinor: number;
}

/**
 * Submissão: congela versão, recalcula orçamento no servidor, reserva saldo ou cria intenção de pagamento pelo valor
 * EM FALTA (sem duplicar carregamento e pagamento). A cobrança externa é criada fora da transacção pelo chamador.
 */
export async function submitCampaign(
  db: PrismaClient,
  p: {
    organizationId: string;
    campaignId: string;
    userId: string;
    expectedTotalMinor: number;
    paymentMethod?: string;
    idempotencyKey: string;
  },
  createIntent: (tx: Tx, amountMinor: number, versionId: string) => Promise<string>,
): Promise<SubmitResult> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${p.campaignId} FOR UPDATE`;
      const c = await tx.campaign.findFirst({
        where: { id: p.campaignId, organizationId: p.organizationId, deletedAt: null },
      });
      if (!c) throw notFound('Campanha');
      const prev = await tx.paymentIntent.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: p.organizationId,
            idempotencyKey: p.idempotencyKey,
          },
        },
      });
      if (prev && c.submittedVersionId) {
        const v = await tx.campaignVersion.findUniqueOrThrow({ where: { id: c.submittedVersionId } });
        return {
          campaignId: c.id,
          versionId: v.id,
          status: c.status as CampaignStatus,
          paymentIntentId: prev.id,
          amountDueMinor: n(prev.amountMinor),
          quote: {
            days: v.days!,
            dailyMinor: n(v.dailyMinor),
            mediaMinor: n(v.mediaMinor),
            feeMinor: n(v.feeMinor),
            taxMinor: n(v.taxMinor),
            totalMinor: n(v.totalMinor),
            feeRuleVersion: v.feeRuleVersion!,
          },
        };
      }
      if (!EDITABLE_STATUSES.includes(c.status as CampaignStatus))
        throw new DomainError('INVALID_STATE', 'Campanha já enviada', 409);
      const cur = await tx.campaignVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
      const d = validateForSubmit(cur.data as CampaignDraft);
      const quote = await quoteFor(tx, {
        dailyMinor: d.dailyMinor!,
        startDate: d.startDate!,
        endDate: d.endDate!,
      });
      if (quote.totalMinor !== p.expectedTotalMinor) {
        throw new DomainError('QUOTE_CHANGED', 'O valor total mudou. Reveja o resumo antes de pagar.', 409, {
          totalMinor: quote.totalMinor,
        });
      }
      if (d.creativeId) {
        const cr = await tx.creative.findFirst({
          where: { id: d.creativeId, organizationId: p.organizationId, deletedAt: null },
        });
        if (!cr)
          throw new DomainError('CREATIVE_NOT_FOUND', 'Criativo não encontrado nesta organização', 422);
      }
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: p.organizationId },
        include: { profile: true },
      });
      if (org.status !== 'ACTIVE') throw new DomainError('ORG_SUSPENDED', 'Organização suspensa', 403);
      if (!org.profile)
        throw new DomainError('PROFILE_MISSING', 'Complete o perfil do negócio antes de enviar', 422);

      // "Outro" usa o negócio associado/guardado (reutilizado entre campanhas); a revisão humana mantém-se
      // obrigatória enquanto a associação for incerta (needsReview).
      const tplSlug = effectiveTemplateSlug(org.profile);
      const tpl = tplSlug ? await tx.audienceTemplate.findUnique({ where: { slug: tplSlug } }) : null;
      const tplVersion = tpl?.currentVersionId
        ? await tx.audienceTemplateVersion.findUnique({ where: { id: tpl.currentVersionId } })
        : null;
      const audience = buildAudiencePayload({
        template: (tplVersion?.data as unknown as TemplateData) ?? null,
        templateVersionId: tplVersion?.id ?? null,
        objective: d.objective as Objective,
        profile: {
          province: org.profile.province,
          latitude: org.profile.latitude ? Number(org.profile.latitude) : null,
          longitude: org.profile.longitude ? Number(org.profile.longitude) : null,
        },
        businessNeedsReview: org.profile.needsReview,
      });

      // Congela a versão submetida (snapshot imutável).
      const last = await tx.campaignVersion.findFirst({
        where: { campaignId: c.id },
        orderBy: { version: 'desc' },
      });
      const sv = await tx.campaignVersion.create({
        data: {
          campaignId: c.id,
          version: (last?.version ?? 0) + 1,
          data: d as any,
          contentHash: hashContent(d),
          days: quote.days,
          dailyMinor: BigInt(quote.dailyMinor),
          mediaMinor: BigInt(quote.mediaMinor),
          feeMinor: BigInt(quote.feeMinor),
          taxMinor: BigInt(quote.taxMinor),
          totalMinor: BigInt(quote.totalMinor),
          feeRuleId: quote.feeRuleId,
          feeRuleVersion: quote.feeRuleVersion,
          audienceTemplateVersionId: tplVersion?.id,
          audiencePayload: audience as any,
          createdById: p.userId,
        },
      });
      await tx.approval.updateMany({
        where: { campaignId: c.id, invalidatedAt: null },
        data: { invalidatedAt: new Date(), invalidReason: 'Nova versão submetida' },
      });
      // Reenvio nunca contorna a liquidação: com liquidação pendente (gasto externo por reconciliar) é recusado.
      if ((await pendingSettlementCount(tx, c.id)) > 0)
        throw new DomainError(
          'SETTLEMENT_PENDING',
          'A liquidação da versão anterior aguarda a reconciliação do gasto externo',
          409,
        );
      // Liberta reserva de versão anterior (reenvio após alterações; nunca publicada: sem gasto externo).
      const oldRes = await tx.reservation.findMany({ where: { campaignId: c.id, status: 'ACTIVE' } });
      for (const r of oldRes)
        await releaseRemaining(tx, {
          reservationId: r.id,
          key: `release:${r.id}:resubmit`,
          reason: 'reenvio com nova versão',
          createdById: p.userId,
        });

      await tx.campaign.update({
        where: { id: c.id },
        data: {
          submittedVersionId: sv.id,
          currentVersionId: sv.id,
          name: d.name!,
          submittedAt: new Date(),
          startsAt: luandaStartOfDayUtc(d.startDate!),
          endsAt: luandaEndExclusiveUtc(d.endDate!),
        },
      });

      const w = await lockWallet(tx, p.organizationId);
      let result: SubmitResult;
      if (w.available >= quote.totalMinor) {
        await reserve(tx, {
          organizationId: p.organizationId,
          campaignId: c.id,
          campaignVersionId: sv.id,
          amountMinor: quote.totalMinor,
          mediaMinor: quote.mediaMinor,
          feeMinor: quote.feeMinor,
          taxMinor: quote.taxMinor,
          createdById: p.userId,
        });
        await transition(tx, c.id, 'AGUARDANDO_APROVACAO', c.status === 'RASCUNHO' ? 'SYSTEM' : 'CLIENT', {
          actorId: p.userId,
          reason: 'Pago com saldo disponível',
        });
        await notify(tx, {
          organizationId: p.organizationId,
          type: 'campaign.awaiting_approval',
          title: 'Campanha enviada',
          body: `"${d.name}" está a aguardar aprovação da Puro Marketing.`,
          link: `/app/campanhas/${c.id}`,
        });
        await notify(tx, {
          audience: 'ADMIN',
          type: 'admin.campaign.pending',
          title: 'Nova campanha para aprovação',
          body: `${org.name}: "${d.name}"`,
          link: `/admin/campanhas/${c.id}`,
        });
        result = {
          campaignId: c.id,
          versionId: sv.id,
          status: 'AGUARDANDO_APROVACAO',
          quote,
          amountDueMinor: 0,
        };
      } else {
        if (!p.paymentMethod)
          throw new DomainError(
            'PAYMENT_METHOD_REQUIRED',
            'Saldo insuficiente: escolha um método de pagamento',
            422,
            { available: w.available, required: quote.totalMinor },
          );
        const due = quote.totalMinor - w.available;
        if (c.status === 'ALTERACOES_SOLICITADAS')
          throw new DomainError(
            'INSUFFICIENT_FUNDS',
            'Carregue saldo para cobrir a nova versão antes de reenviar',
            409,
            { due },
          );
        const intentId = await createIntent(tx, due, sv.id);
        await transition(tx, c.id, 'AGUARDANDO_PAGAMENTO', 'CLIENT', {
          actorId: p.userId,
          reason: `Pagamento em falta: ${due}`,
        });
        result = {
          campaignId: c.id,
          versionId: sv.id,
          status: 'AGUARDANDO_PAGAMENTO',
          quote,
          paymentIntentId: intentId,
          amountDueMinor: due,
        };
      }
      await audit(tx, {
        actorType: 'USER',
        actorUserId: p.userId,
        organizationId: p.organizationId,
        action: 'campaign.submit',
        targetType: 'campaign',
        targetId: c.id,
        data: { versionId: sv.id, total: quote.totalMinor, status: result.status },
      });
      return result;
    },
    { timeout: 20_000 },
  );
}

/** Após crédito confirmado de um pagamento de campanha: reserva e envia para aprovação (se ainda aplicável). */
export async function onCampaignPaymentConfirmed(
  tx: Tx,
  p: { organizationId: string; campaignId: string; campaignVersionId: string },
) {
  const c = await tx.campaign.findUnique({ where: { id: p.campaignId } });
  if (!c || c.status !== 'AGUARDANDO_PAGAMENTO' || c.submittedVersionId !== p.campaignVersionId)
    return { reserved: false, reason: 'campanha já não aguarda este pagamento' };
  const v = await tx.campaignVersion.findUniqueOrThrow({ where: { id: p.campaignVersionId } });
  try {
    await reserve(tx, {
      organizationId: p.organizationId,
      campaignId: c.id,
      campaignVersionId: v.id,
      amountMinor: n(v.totalMinor),
      mediaMinor: n(v.mediaMinor),
      feeMinor: n(v.feeMinor),
      taxMinor: n(v.taxMinor),
    });
  } catch (e) {
    if (e instanceof DomainError && e.code === 'INSUFFICIENT_FUNDS') {
      await notify(tx, {
        organizationId: p.organizationId,
        type: 'campaign.funds_insufficient',
        title: 'Saldo insuficiente',
        body: 'O pagamento foi creditado mas o saldo não cobre a campanha. Carregue o valor em falta.',
        link: `/app/campanhas/${c.id}`,
      });
      return { reserved: false, reason: 'saldo insuficiente' };
    }
    throw e;
  }
  await transition(tx, c.id, 'AGUARDANDO_APROVACAO', 'SYSTEM', {
    reason: 'Pagamento confirmado e montante reservado',
  });
  await notify(tx, {
    organizationId: p.organizationId,
    type: 'campaign.awaiting_approval',
    title: 'Pagamento confirmado',
    body: 'A campanha está a aguardar aprovação da Puro Marketing.',
    link: `/app/campanhas/${c.id}`,
  });
  await notify(tx, {
    audience: 'ADMIN',
    type: 'admin.campaign.pending',
    title: 'Nova campanha para aprovação',
    body: c.name,
    link: `/admin/campanhas/${c.id}`,
  });
  return { reserved: true };
}

// ───────────── Decisões administrativas ─────────────

export async function approveCampaign(
  db: PrismaClient,
  p: { campaignId: string; versionId: string; adminId: string; internalNote?: string },
) {
  return db.$transaction(async (tx) => {
    const c = await tx.campaign.findUnique({ where: { id: p.campaignId } });
    if (!c) throw notFound('Campanha');
    if (c.status !== 'AGUARDANDO_APROVACAO')
      throw new DomainError('INVALID_STATE', 'A campanha não está a aguardar aprovação', 409);
    if (c.submittedVersionId !== p.versionId)
      throw new DomainError('VERSION_MISMATCH', 'A versão avaliada já não é a versão submetida', 409);
    const v = await tx.campaignVersion.findUniqueOrThrow({ where: { id: p.versionId } });
    const vd = v.data as CampaignDraft;
    if (vd.startDate && vd.startDate < todayInLuanda())
      throw new DomainError(
        'DATES_EXPIRED',
        'A data de início já passou. Peça alterações ao cliente para novas datas — as datas nunca são deslocadas sem confirmação.',
        409,
      );
    const res = await tx.reservation.findFirst({ where: { campaignVersionId: v.id, status: 'ACTIVE' } });
    if (!res || n(res.amountMinor) - n(res.consumedMinor) - n(res.releasedMinor) < n(v.totalMinor)) {
      throw new DomainError('RESERVATION_MISSING', 'Reserva confirmada não cobre o valor aprovado', 409);
    }
    const assignment = await tx.accountAssignment.findFirst({
      where: { organizationId: c.organizationId, provider: c.provider, endedAt: null },
    });
    if (!assignment)
      throw new DomainError(
        'NO_AD_ACCOUNT',
        'Mapeie uma conta publicitária para esta organização antes de aprovar',
        409,
      );
    const approval = await tx.approval.create({
      data: {
        campaignId: c.id,
        campaignVersionId: v.id,
        reservationId: res.id,
        decision: 'APPROVED',
        internalNote: p.internalNote,
        decidedById: p.adminId,
      },
    });
    await tx.campaign.update({ where: { id: c.id }, data: { approvedVersionId: v.id } });
    await transition(tx, c.id, 'APROVADA', 'ADMIN', { actorId: p.adminId, reason: 'Aprovada' });
    const job = await tx.publicationJob.create({
      data: { campaignId: c.id, approvalId: approval.id, campaignVersionId: v.id },
    });
    await enqueueOutbox(tx, 'publication.requested', `publication:${job.id}`, { jobId: job.id });
    await notify(tx, {
      organizationId: c.organizationId,
      type: 'campaign.approved',
      title: 'Campanha aprovada',
      body: `"${c.name}" foi aprovada pela Puro Marketing e vai ser enviada à plataforma.`,
      link: `/app/campanhas/${c.id}`,
    });
    await audit(tx, {
      actorType: 'ADMIN',
      actorUserId: p.adminId,
      organizationId: c.organizationId,
      action: 'campaign.approve',
      targetType: 'campaign',
      targetId: c.id,
      data: { versionId: v.id, approvalId: approval.id, jobId: job.id },
    });
    return { approvalId: approval.id, jobId: job.id };
  });
}

export async function requestChanges(
  db: PrismaClient,
  p: { campaignId: string; versionId: string; adminId: string; reason: string },
) {
  if (!p.reason?.trim()) throw new DomainError('REASON_REQUIRED', 'Indique o motivo', 422);
  return db.$transaction(async (tx) => {
    const c = await tx.campaign.findUnique({ where: { id: p.campaignId } });
    if (!c) throw notFound('Campanha');
    if (c.submittedVersionId !== p.versionId)
      throw new DomainError('VERSION_MISMATCH', 'Versão desactualizada', 409);
    await tx.approval.create({
      data: {
        campaignId: c.id,
        campaignVersionId: p.versionId,
        decision: 'CHANGES_REQUESTED',
        reason: p.reason,
        decidedById: p.adminId,
      },
    });
    await transition(tx, c.id, 'ALTERACOES_SOLICITADAS', 'ADMIN', {
      actorId: p.adminId,
      reason: p.reason,
      expectFrom: ['AGUARDANDO_APROVACAO'],
    });
    await notify(tx, {
      organizationId: c.organizationId,
      type: 'campaign.changes_requested',
      title: 'Alterações solicitadas',
      body: p.reason,
      link: `/app/campanhas/${c.id}`,
    });
    await audit(tx, {
      actorType: 'ADMIN',
      actorUserId: p.adminId,
      organizationId: c.organizationId,
      action: 'campaign.request_changes',
      targetType: 'campaign',
      targetId: c.id,
      data: { reason: p.reason },
    });
  });
}

export async function rejectCampaign(
  db: PrismaClient,
  p: { campaignId: string; versionId: string; adminId: string; reason: string },
) {
  if (!p.reason?.trim()) throw new DomainError('REASON_REQUIRED', 'Indique o motivo', 422);
  return db.$transaction(async (tx) => {
    const c = await tx.campaign.findUnique({ where: { id: p.campaignId } });
    if (!c) throw notFound('Campanha');
    if (c.submittedVersionId !== p.versionId)
      throw new DomainError('VERSION_MISMATCH', 'Versão desactualizada', 409);
    await tx.approval.create({
      data: {
        campaignId: c.id,
        campaignVersionId: p.versionId,
        decision: 'REJECTED',
        reason: p.reason,
        decidedById: p.adminId,
      },
    });
    await transition(tx, c.id, 'REJEITADA_INTERNA', 'ADMIN', {
      actorId: p.adminId,
      reason: p.reason,
      expectFrom: ['AGUARDANDO_APROVACAO'],
    });
    // Rejeição antes da publicação: nada chegou à plataforma → liquidação imediata segundo a política.
    await settleWithoutExternal(tx, {
      campaignId: c.id,
      terminal: 'REJECTED',
      actorId: p.adminId,
      reason: p.reason,
    });
    await notify(tx, {
      organizationId: c.organizationId,
      type: 'campaign.rejected',
      title: 'Campanha rejeitada',
      body: `${p.reason} A devolução segue a política de devoluções e já está no seu saldo.`,
      link: `/app/campanhas/${c.id}`,
    });
    await audit(tx, {
      actorType: 'ADMIN',
      actorUserId: p.adminId,
      organizationId: c.organizationId,
      action: 'campaign.reject',
      targetType: 'campaign',
      targetId: c.id,
      data: { reason: p.reason },
    });
  });
}

/**
 * Cancelamento (FIN-3).
 *  - Sem objectos externos (nunca chegou à plataforma): liquidação imediata — devolução integral por defeito.
 *  - Com objectos externos (só administração): os objectos são pausados na plataforma e a liquidação fica
 *    PENDENTE até à reconciliação do gasto externo (nunca há devolução antes disso). Se já houve veiculação,
 *    aplica-se a cobrança proporcional da taxa; sem veiculação, devolução integral.
 *  - `technicalFailure` (só administração): falha técnica da PM2.0 na publicação — exige evidência
 *    (ERRO_PUBLICACAO ou job de publicação em intervenção/falha).
 */
export async function cancelCampaign(
  db: PrismaClient,
  p: {
    campaignId: string;
    actor: 'CLIENT' | 'ADMIN';
    userId: string;
    organizationId?: string;
    reason: string;
    technicalFailure?: boolean;
    now?: Date;
  },
  adapters?: (provider: string) => { pause(objects: any[]): Promise<void> },
) {
  const now = p.now ?? new Date();
  const c0 = await db.campaign.findFirst({
    where: { id: p.campaignId, ...(p.organizationId ? { organizationId: p.organizationId } : {}) },
  });
  if (!c0) throw notFound('Campanha');
  if (p.technicalFailure && p.actor !== 'ADMIN')
    throw new DomainError('FORBIDDEN', 'Só a administração pode registar falha técnica', 403);
  const objects = await db.externalCampaignObject.findMany({ where: { campaignId: c0.id } });
  if (objects.length > 0) {
    if (p.actor !== 'ADMIN')
      throw new DomainError(
        'INVALID_STATE',
        'Campanha já publicada: peça a pausa ou contacte o suporte',
        409,
      );
    if (!adapters)
      throw new DomainError('PUBLISHED', 'Existem objectos externos: é necessário pausar na plataforma', 409);
    if (c0.status === 'EM_PUBLICACAO')
      throw new DomainError('INVALID_STATE', 'Publicação em curso: aguarde ou pause antes de cancelar', 409);
    // Pausa na plataforma ANTES de mudar o estado interno (sem pausa confirmada, nada muda).
    await adapters(c0.provider).pause(
      objects.map((o) => ({
        objectType: o.objectType,
        externalId: o.externalId,
        idempotencyKey: o.idempotencyKey,
      })),
    );
  }
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${c0.id} FOR UPDATE`;
    const c = await tx.campaign.findUniqueOrThrow({ where: { id: c0.id } });
    const allowedClient: CampaignStatus[] = [
      'RASCUNHO',
      'AGUARDANDO_PAGAMENTO',
      'AGUARDANDO_APROVACAO',
      'ALTERACOES_SOLICITADAS',
    ];
    if (p.actor === 'CLIENT' && !allowedClient.includes(c.status as CampaignStatus)) {
      throw new DomainError(
        'INVALID_STATE',
        'Campanha já publicada: peça a pausa ou contacte o suporte',
        409,
      );
    }
    if (p.technicalFailure) {
      const failedJob = await tx.publicationJob.count({
        where: { campaignId: c.id, status: { in: ['NEEDS_INTERVENTION', 'FAILED_RETRYABLE'] } },
      });
      if (c.status !== 'ERRO_PUBLICACAO' && failedJob === 0)
        throw new DomainError(
          'TECHNICAL_FAILURE_UNPROVEN',
          'Sem registo de falha técnica de publicação para esta campanha',
          409,
        );
    }
    await transition(tx, c.id, 'CANCELADA', p.actor === 'CLIENT' ? 'CLIENT' : 'ADMIN', {
      actorId: p.userId,
      reason: p.reason,
    });
    await tx.publicationJob.updateMany({
      where: { campaignId: c.id, status: { in: ['PENDING', 'FAILED_RETRYABLE', 'NEEDS_INTERVENTION'] } },
      data: { status: 'CANCELLED' },
    });
    let pendingReconciliation = false;
    if (objects.length > 0) {
      const policy = await getRefundPolicy(tx);
      await openSettlements(tx, {
        campaignId: c.id,
        terminal: 'CANCELLED',
        requiresExternalReconciliation: true,
        settleAfter: new Date(now.getTime() + policy.settlementDelayHours * 3600_000),
        technicalFailure: p.technicalFailure,
        requestedById: p.userId,
        reason: p.reason,
      });
      pendingReconciliation = true;
      await notify(tx, {
        organizationId: c.organizationId,
        type: 'campaign.cancelled',
        title: 'Campanha cancelada',
        body: 'A campanha foi pausada na plataforma. A devolução será feita após a reconciliação do gasto.',
        link: `/app/campanhas/${c.id}`,
      });
    } else {
      await settleWithoutExternal(tx, {
        campaignId: c.id,
        terminal: 'CANCELLED',
        technicalFailure: p.technicalFailure,
        actorId: p.userId,
        reason: p.reason,
        now,
      });
    }
    await audit(tx, {
      actorType: p.actor === 'CLIENT' ? 'USER' : 'ADMIN',
      actorUserId: p.userId,
      organizationId: c.organizationId,
      action: 'campaign.cancel',
      targetType: 'campaign',
      targetId: c.id,
      data: { reason: p.reason, technicalFailure: !!p.technicalFailure, pendingReconciliation },
    });
    return { pendingReconciliation };
  });
}

export async function duplicateCampaign(
  db: PrismaClient,
  p: { organizationId: string; campaignId: string; userId: string },
) {
  const c = await db.campaign.findFirst({
    where: { id: p.campaignId, organizationId: p.organizationId, deletedAt: null },
  });
  if (!c) throw notFound('Campanha');
  const v = await db.campaignVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
  const d = {
    ...(v.data as CampaignDraft),
    name: `${c.name} (cópia)`.slice(0, 120),
    startDate: undefined,
    endDate: undefined,
  };
  const created = await createDraft(db, { organizationId: p.organizationId, userId: p.userId, draft: d });
  await db.campaign.update({ where: { id: created.id }, data: { duplicatedFromId: c.id } });
  return created;
}
