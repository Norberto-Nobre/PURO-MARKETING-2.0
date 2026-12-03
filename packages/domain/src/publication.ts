import { AppConfig, publicationAllowed } from '@pm2/config';
import { CampaignDraft, CampaignStatus, aoaMinorToPlatformUnits, todayInLuanda } from '@pm2/contracts';
import { PrismaClient, n } from '@pm2/database';
import {
  AdPlatformAdapter,
  ExternalObjectRecord,
  ExternalObjectStore,
  IntegrationError,
  PublishContext,
} from '@pm2/integrations';
import { audit, enqueueOutbox, notify } from './audit';
import { AudiencePayload } from './audience';
import { transition } from './campaigns';
import { consume } from './ledger';
import { publicationBlocked } from './settings';
import { StorageDriver } from './storage';
import { resolveFxQuote } from './fx';

type AssetRow = { id: string; type: string; externalId: string };

/** Posicionamentos automáticos: Facebook sempre; Instagram apenas com conta IG autorizada. */
export function autoPlacements(assets: AssetRow[]): string[] {
  return assets.some((a) => a.type === 'IG_ACCOUNT') ? ['FACEBOOK', 'INSTAGRAM'] : ['FACEBOOK'];
}

/** Página escolhida pelo cliente (activo autorizado da própria organização) ou a primeira autorizada. */
export function pickPage(assets: AssetRow[], pageAssetId?: string | null): AssetRow | undefined {
  const pages = assets.filter((a) => a.type === 'FB_PAGE');
  return (pageAssetId && pages.find((a) => a.id === pageAssetId)) || pages[0];
}

export type AdapterFactory = (provider: string) => AdPlatformAdapter;
const MAX_ATTEMPTS = 5;

export function prismaObjectStore(
  db: PrismaClient,
  base: {
    campaignId: string;
    campaignVersionId: string;
    provider: string;
    adAccountExtId: string;
    isMock: boolean;
  },
): ExternalObjectStore {
  return {
    async find(idempotencyKey) {
      const r = await db.externalCampaignObject.findUnique({ where: { idempotencyKey } });
      return r
        ? {
            objectType: r.objectType as ExternalObjectRecord['objectType'],
            externalId: r.externalId,
            idempotencyKey,
          }
        : null;
    },
    async save(rec) {
      await db.externalCampaignObject.upsert({
        where: { idempotencyKey: rec.idempotencyKey },
        update: {},
        create: {
          ...base,
          objectType: rec.objectType,
          externalId: rec.externalId,
          idempotencyKey: rec.idempotencyKey,
          configuredStatus: rec.configuredStatus,
          requestPayload: (rec.requestPayload as any) ?? undefined,
        },
      });
    },
  };
}

interface Deps {
  db: PrismaClient;
  config: AppConfig;
  adapters: AdapterFactory;
  storage: StorageDriver;
  workerId: string;
  now?: () => Date;
}

async function intervene(d: Deps, jobId: string, campaignId: string, reason: string, toError = false) {
  await d.db.$transaction(async (tx) => {
    await tx.publicationJob.update({
      where: { id: jobId },
      data: { status: 'NEEDS_INTERVENTION', lastError: reason.slice(0, 2000), lockedBy: null },
    });
    if (toError) {
      const c = await tx.campaign.findUnique({ where: { id: campaignId } });
      if (c && (c.status === 'APROVADA' || c.status === 'EM_PUBLICACAO'))
        await transition(tx, campaignId, 'ERRO_PUBLICACAO', 'WORKER', { reason });
    }
    await notify(tx, {
      audience: 'ADMIN',
      type: 'admin.publication.intervention',
      title: 'Publicação requer intervenção',
      body: reason.slice(0, 500),
      link: `/admin/campanhas/${campaignId}`,
    });
    await audit(tx, {
      actorType: 'WORKER',
      action: 'publication.needs_intervention',
      targetType: 'campaign',
      targetId: campaignId,
      data: { jobId, reason },
    });
  });
  return { status: 'NEEDS_INTERVENTION' as const, reason };
}

/** Verificações obrigatórias imediatamente antes de qualquer escrita externa ou activação. */
async function gate(d: Deps, jobId: string) {
  const job = await d.db.publicationJob.findUniqueOrThrow({ where: { id: jobId } });
  const c = await d.db.campaign.findUniqueOrThrow({
    where: { id: job.campaignId },
    include: { organization: { include: { profile: true } } },
  });
  const approval = await d.db.approval.findUnique({ where: { id: job.approvalId } });
  const problems: string[] = [];
  if (!approval || approval.decision !== 'APPROVED' || approval.invalidatedAt)
    problems.push('Aprovação inexistente ou invalidada');
  if (
    approval &&
    (approval.campaignVersionId !== job.campaignVersionId || c.approvedVersionId !== job.campaignVersionId)
  )
    problems.push('Versão aprovada difere da versão a publicar');
  const v = await d.db.campaignVersion.findUniqueOrThrow({ where: { id: job.campaignVersionId } });
  const res = approval?.reservationId
    ? await d.db.reservation.findUnique({ where: { id: approval.reservationId } })
    : null;
  if (
    !res ||
    !['ACTIVE', 'CONSUMED', 'PARTIALLY_RELEASED'].includes(res.status) ||
    n(res.amountMinor) < n(v.totalMinor) ||
    n(res.releasedMinor) > 0
  )
    problems.push('Reserva confirmada não cobre o valor aprovado');
  if (c.organization.status !== 'ACTIVE') problems.push('Organização suspensa');
  if (await publicationBlocked(d.db, c.provider))
    problems.push('Publicações bloqueadas pelo interruptor administrativo');
  const assignment = await d.db.accountAssignment.findFirst({
    where: { organizationId: c.organizationId, provider: c.provider, endedAt: null },
    include: { adAccount: true },
  });
  if (!assignment) problems.push('Sem conta publicitária mapeada');
  if (assignment && assignment.adAccount.healthStatus === 'ERROR')
    problems.push(`Conta publicitária com erro: ${assignment.adAccount.healthDetail ?? ''}`);
  return { job, c, v, res, assignment, problems };
}

export async function processPublicationJob(
  d: Deps,
  jobId: string,
): Promise<{ status: string; reason?: string }> {
  const now = d.now?.() ?? new Date();
  const claimed = await d.db.publicationJob.updateMany({
    where: { id: jobId, status: { in: ['PENDING', 'FAILED_RETRYABLE'] }, nextRunAt: { lte: now } },
    data: { status: 'RUNNING', lockedBy: d.workerId, lockedAt: now, attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return { status: 'SKIPPED' };

  const g = await gate(d, jobId);
  if (g.problems.length) return intervene(d, jobId, g.c.id, g.problems.join('; '));
  const { job, c, v, res, assignment } = g;
  const adapter = d.adapters(c.provider);
  if (adapter.mode === 'unavailable') return intervene(d, jobId, c.id, `${c.provider} não disponível`);
  if (adapter.mode === 'real' && !d.config.AD_PUBLICATION_ENABLED) {
    return intervene(d, jobId, c.id, 'AD_PUBLICATION_ENABLED=false: nenhum objecto externo foi criado');
  }

  const draft = v.data as CampaignDraft;
  const audience = v.audiencePayload as unknown as AudiencePayload;
  const acc = assignment!.adAccount;
  let budget = n(v.mediaMinor);
  let fxQuoteId: string | undefined;
  if (acc.currency !== 'AOA') {
    const fx = await resolveFxQuote(d.db, acc.currency, now, d.config.META_EXCHANGE_RATE_AOA_PER_USD);
    if (!fx) return intervene(d, jobId, c.id, `Sem cotação AOA/${acc.currency} válida`);
    // Unidades da Marketing API respeitando o offset oficial da moeda (USD: cêntimos; JPY: unidades).
    budget = aoaMinorToPlatformUnits(budget, n(fx.rateScaled), acc.currency);
    fxQuoteId = fx.id;
  }

  if (c.status === 'APROVADA')
    await d.db.$transaction((tx) =>
      transition(tx, c.id, 'EM_PUBLICACAO', 'WORKER', { reason: `Job ${jobId}` }),
    );
  await d.db.campaignPlatform.upsert({
    where: { campaignId_provider: { campaignId: c.id, provider: c.provider } },
    update: {
      adAccountId: acc.id,
      budgetMinor: v.mediaMinor,
      platformCurrency: acc.currency,
      platformBudgetMinor: BigInt(budget),
      fxQuoteId,
    },
    create: {
      campaignId: c.id,
      provider: c.provider,
      adAccountId: acc.id,
      budgetMinor: v.mediaMinor,
      platformCurrency: acc.currency,
      platformBudgetMinor: BigInt(budget),
      fxQuoteId,
    },
  });

  const assets = await d.db.platformAsset.findMany({
    where: { organizationId: c.organizationId, provider: c.provider, status: 'AUTHORIZED' },
  });
  const chosenPage = (draft as { pageAssetId?: string | null }).pageAssetId;
  if (chosenPage && !assets.some((a) => a.id === chosenPage && a.type === 'FB_PAGE'))
    return intervene(
      d,
      jobId,
      c.id,
      'A Página escolhida pelo cliente já não está autorizada: pedir nova autorização (nunca se usa outra página automaticamente)',
      true,
    );
  const creative = draft.creativeId
    ? await d.db.creative.findFirst({ where: { id: draft.creativeId, organizationId: c.organizationId } })
    : null;
  const profile = c.organization.profile;
  const startTime = c.startsAt && c.startsAt > now ? c.startsAt : new Date(now.getTime() + 15 * 60_000);
  if (draft.startDate && draft.startDate < todayInLuanda(now))
    return intervene(
      d,
      jobId,
      c.id,
      'A data de início aprovada já passou: pedir novas datas ao cliente (as datas nunca são deslocadas silenciosamente)',
      true,
    );
  if (c.endsAt && c.endsAt <= startTime)
    return intervene(
      d,
      jobId,
      c.id,
      'Datas expiradas: solicitar reagendamento ao cliente (datas nunca são deslocadas silenciosamente)',
      true,
    );

  const ctx: PublishContext = {
    campaignId: c.id,
    campaignVersionId: v.id,
    tag: `pm2-${v.id}`,
    adAccountExternalId: acc.externalId,
    accountCurrency: acc.currency,
    objective: draft.objective!,
    destination: draft.destination!,
    format: draft.format!,
    // Posicionamento automático (o cliente já não escolhe): Instagram só quando há conta IG autorizada.
    placements: autoPlacements(assets),
    name: draft.name ?? c.name,
    primaryText: draft.primaryText ?? '',
    headline: draft.headline,
    callToAction: draft.callToAction,
    destinationUrl: draft.destinationUrl || undefined,
    whatsappNumber: draft.whatsappNumber || profile?.whatsappNumber || undefined,
    // Identidade escolhida no ecrã preparatório; nunca a página oficial da Puro Marketing (META_PAGE_ID).
    pageId: pickPage(assets, (draft as any).pageAssetId)?.externalId,
    instagramAccountId: assets.find((a) => a.type === 'IG_ACCOUNT')?.externalId,
    existingPostId: draft.existingPostId ?? undefined,
    media: creative
      ? {
          type: creative.type as 'IMAGE' | 'VIDEO',
          filename: `${creative.id}.${creative.mime.split('/')[1]}`,
          mime: creative.mime,
          bytes: () => d.storage.get(creative.storageKey),
        }
      : undefined,
    lifetimeBudgetMinor: budget,
    startTime,
    endTime: c.endsAt!,
    geo: {
      mode: audience.geo.mode,
      country: 'AO',
      province: audience.geo.province,
      latitude: audience.geo.latitude,
      longitude: audience.geo.longitude,
      radiusKm: audience.geo.radiusKm,
    },
    regulated: audience.regulated,
    scheduleMode: draft.scheduleMode ?? 'AUTO',
  };

  const issues = await adapter.validate(ctx);
  const blocking = issues.filter((i) => i.blocking);
  if (blocking.length)
    return intervene(d, jobId, c.id, `Validação: ${blocking.map((i) => i.message).join('; ')}`, true);

  const store = prismaObjectStore(d.db, {
    campaignId: c.id,
    campaignVersionId: v.id,
    provider: c.provider,
    adAccountExtId: acc.externalId,
    isMock: adapter.mode === 'mock',
  });
  let objects: ExternalObjectRecord[];
  try {
    await d.db.publicationJob.update({ where: { id: jobId }, data: { step: 'PUBLISH_PAUSED' } });
    objects = (await adapter.publishPaused(ctx, store)).objects;
  } catch (e) {
    const err = e instanceof IntegrationError ? e : undefined;
    const msg = (e as Error).message;
    if ((err?.retryable || err?.kind === 'TIMEOUT_UNKNOWN') && job.attempts + 1 < MAX_ATTEMPTS) {
      const delay = Math.min(30 * 60_000, 30_000 * 2 ** job.attempts);
      await d.db.publicationJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED_RETRYABLE',
          lastError: msg,
          lockedBy: null,
          nextRunAt: new Date(now.getTime() + delay),
        },
      });
      await d.db.$transaction((tx) =>
        enqueueOutbox(
          tx,
          'publication.requested',
          `publication:${jobId}:retry:${job.attempts + 1}`,
          { jobId },
          new Date(now.getTime() + delay),
        ),
      );
      return { status: 'FAILED_RETRYABLE', reason: msg };
    }
    return intervene(d, jobId, c.id, `Falha na publicação: ${msg}`, true);
  }

  // Revalidação final imediatamente antes de activar.
  const g2 = await gate(d, jobId);
  if (g2.problems.length)
    return intervene(d, jobId, c.id, `Bloqueado antes da activação: ${g2.problems.join('; ')}`);
  const canActivate = adapter.mode === 'mock' || publicationAllowed(d.config, c.provider);
  let finalStatus: CampaignStatus;
  if (canActivate) {
    await adapter.activate(objects);
    finalStatus = 'EM_ANALISE_EXTERNA';
  } else {
    finalStatus = 'PAUSADA';
  }

  await d.db.$transaction(async (tx) => {
    await transition(tx, c.id, finalStatus, 'WORKER', {
      reason: canActivate
        ? adapter.mode === 'mock'
          ? 'MODO MOCK: objectos simulados, nenhum anúncio real'
          : 'Enviada à plataforma; aguarda análise externa'
        : 'Objectos criados em PAUSED; activação desligada (META_PUBLICATION_ENABLED=false)',
    });
    if (canActivate && res) {
      await consume(tx, {
        reservationId: res.id,
        mediaMinor: 0,
        feeMinor: n(res.feeMinor),
        taxMinor: n(res.taxMinor),
        key: `consume:${res.id}:fee`,
        description: 'Taxa de serviço PM2.0 (campanha enviada)',
      });
    }
    await tx.publicationJob.update({
      where: { id: jobId },
      data: { status: 'SUCCEEDED', step: 'DONE', completedAt: new Date(), lockedBy: null, lastError: null },
    });
    await enqueueOutbox(
      tx,
      'campaign.sync',
      `sync:${c.id}:initial`,
      { campaignId: c.id },
      new Date(now.getTime() + 60_000),
    );
    await notify(tx, {
      organizationId: c.organizationId,
      type: 'campaign.published',
      title: canActivate ? 'Campanha enviada à plataforma' : 'Campanha preparada (em pausa)',
      body: canActivate
        ? 'A plataforma vai analisar o anúncio antes da veiculação.'
        : 'A campanha foi preparada em pausa e aguarda activação pela Puro Marketing.',
      link: `/app/campanhas/${c.id}`,
    });
    await audit(tx, {
      actorType: 'WORKER',
      organizationId: c.organizationId,
      action: 'publication.done',
      targetType: 'campaign',
      targetId: c.id,
      data: {
        jobId,
        mode: adapter.mode,
        activated: canActivate,
        objects: objects.map((o) => `${o.objectType}:${o.externalId}`),
      },
    });
  });
  return { status: 'SUCCEEDED' };
}
