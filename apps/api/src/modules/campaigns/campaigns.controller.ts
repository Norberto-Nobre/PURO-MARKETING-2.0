import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  BUSINESS_CATALOG,
  CampaignStatusLabels,
  ObjectiveLabels,
  PROVIDER_CAPABILITIES,
  QUICK_DURATIONS,
  TEXT_LIMITS,
  campaignDraftSchema,
  quoteRequestSchema,
  submitCampaignSchema,
  todayInLuanda,
} from '@pm2/contracts';
import { n } from '@pm2/database';
import {
  AdapterFactory,
  DomainError,
  activeFeeRule,
  cancelCampaign,
  createDraft,
  createPaymentIntentTx,
  effectiveTemplateSlug,
  dispatchCharge,
  duplicateCampaign,
  notify,
  pauseCampaign,
  quoteFor,
  submitCampaign,
  updateDraft,
} from '@pm2/domain';
import { PaymentProvider } from '@pm2/integrations';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequireOrg } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { ADAPTERS, PAYMENT_PROVIDER } from '../../common/tokens';
import { Z } from '../../common/zod.pipe';
import { serializeIntent } from '../../common/serializers';

@ApiTags('campaigns')
@RequireOrg()
@Controller('campaigns')
export class CampaignsController {
  constructor(
    private readonly db: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    @Inject(ADAPTERS) private readonly adapters: AdapterFactory,
  ) {}

  /** Opções do assistente de dois passos: só o que a plataforma suporta realmente. */
  @Get('options')
  async options(@CurrentOrg() org: OrgContext) {
    const profile = await this.db.businessProfile.findUnique({ where: { organizationId: org.id } });
    const effSlug = profile ? effectiveTemplateSlug(profile) : null;
    const tpl = BUSINESS_CATALOG.find((t) => t.slug === effSlug);
    const tplRow = effSlug ? await this.db.audienceTemplate.findUnique({ where: { slug: effSlug } }) : null;
    const tplVersion = tplRow?.currentVersionId
      ? await this.db.audienceTemplateVersion.findUnique({ where: { id: tplRow.currentVersionId } })
      : null;
    const geoMode = ((tplVersion?.data as any)?.geoMode ?? 'COUNTRY') as string;
    let limits: any = null;
    try {
      const r = await activeFeeRule(this.db);
      const fr = await this.db.feeRule.findUnique({ where: { id: r.id! } });
      limits = {
        minDailyMinor: r.minDailyMinor,
        maxDailyMinor: r.maxDailyMinor,
        maxDays: r.maxDays,
        feeBps: r.feeBps,
        fixedFeeMinor: r.fixedFeeMinor,
        taxBps: r.taxBps,
        taxBase: r.taxBase,
        illustrative: fr?.illustrative ?? false,
      };
    } catch {
      limits = null;
    }
    const assets = await this.db.platformAsset.findMany({
      where: { organizationId: org.id, status: 'AUTHORIZED' },
      select: { id: true, type: true, name: true, provider: true },
      orderBy: { createdAt: 'asc' },
    });
    const connections = await this.db.connectedAccount.findMany({
      where: { organizationId: org.id, status: 'CONNECTED' },
      select: { provider: true, displayName: true },
    });
    return {
      today: todayInLuanda(),
      quickDurations: QUICK_DURATIONS,
      providers: Object.values(PROVIDER_CAPABILITIES).map((p) => ({
        provider: p.provider,
        displayName: p.displayName,
        enabled: p.enabledForClients,
        notes: p.notes,
        placements: p.placements,
        objectives: p.objectives,
      })),
      objectiveLabels: ObjectiveLabels,
      recommendedObjective: tpl?.recommendedObjective ?? 'MESSAGES',
      businessObjectives: tpl?.objectives ?? null,
      businessType: profile
        ? {
            slug: profile.businessTypeSlug,
            name:
              profile.businessTypeSlug === 'outro'
                ? (profile.businessTypeOther ?? 'Outro')
                : (tplRow?.name ?? tpl?.name ?? profile.businessTypeSlug),
            audienceName: tplRow?.name ?? null,
            needsReview: profile.needsReview,
            regulated: tpl?.regulated ?? 'NONE',
          }
        : null,
      // Público aplicado automaticamente (o cliente não define localização, idade, interesses nem posicionamentos).
      audience: {
        automatic: true,
        location:
          geoMode === 'COUNTRY'
            ? 'Angola (todo o país)'
            : geoMode === 'PROVINCE'
              ? `Angola — ${profile?.province ?? 'província do negócio'}`
              : 'Angola — perto do negócio',
        placements: assets.some((a) => a.type === 'IG_ACCOUNT') ? 'Facebook e Instagram' : 'Facebook',
      },
      connections: connections.map((c) => ({ provider: c.provider, displayName: c.displayName })),
      profile: profile
        ? {
            province: profile.province,
            whatsappNumber: profile.whatsappNumber,
            website: profile.website,
            hasCoordinates: profile.latitude != null,
          }
        : null,
      textLimits: TEXT_LIMITS.META,
      limits,
      paymentMethods: this.payments.enabledMethods(),
      paymentEnvironment: this.payments.environment,
      assets,
      reachEstimate: {
        available: false,
        reason:
          'Estimativa de alcance indisponível até validação com a API da plataforma para a conta mapeada.',
      },
    };
  }

  @Get()
  async list(@CurrentOrg() org: OrgContext, @Query('status') status?: string, @Query('q') q?: string) {
    const items = await this.db.campaign.findMany({
      where: {
        organizationId: org.id,
        deletedAt: null,
        ...(status ? { status: String(status) } : {}),
        ...(q ? { name: { contains: String(q).slice(0, 80) } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    const versions = await this.db.campaignVersion.findMany({
      where: { id: { in: items.map((c) => c.submittedVersionId ?? c.currentVersionId!).filter(Boolean) } },
    });
    const reservations = await this.db.reservation.findMany({
      where: { campaignId: { in: items.map((c) => c.id) } },
      orderBy: { createdAt: 'desc' },
      select: { campaignId: true, amountMinor: true, consumedMinor: true, releasedMinor: true },
    });
    return items.map((c) => {
      const v = versions.find((x) => x.id === (c.submittedVersionId ?? c.currentVersionId));
      const r = reservations.find((x) => x.campaignId === c.id);
      const d = (v?.data ?? {}) as any;
      return {
        id: c.id,
        name: c.name,
        status: c.status,
        statusLabel: CampaignStatusLabels[c.status as keyof typeof CampaignStatusLabels],
        provider: c.provider,
        objective: d.objective ?? null,
        startDate: d.startDate ?? null,
        endDate: d.endDate ?? null,
        totalMinor: v?.totalMinor ? n(v.totalMinor) : null,
        /** Orçamento reservado ainda não consumido nem libertado (null se não houver reserva). */
        remainingMinor: r ? n(r.amountMinor) - n(r.consumedMinor) - n(r.releasedMinor) : null,
        updatedAt: c.updatedAt,
      };
    });
  }

  @Post()
  async create(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Body(Z(campaignDraftSchema)) body: any,
  ) {
    const c = await createDraft(this.db, { organizationId: org.id, userId: u.id, draft: body });
    return { id: c.id };
  }

  @Post('quote')
  @HttpCode(200)
  async quote(@Body(Z(quoteRequestSchema)) body: any) {
    const q = await quoteFor(this.db, body);
    return {
      ...q,
      currency: 'AOA',
      note: 'O valor diário é um orçamento médio; o consumo real pode variar por dia conforme as regras da plataforma.',
    };
  }

  @Get(':id')
  async detail(@CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const c = await this.db.campaign.findFirst({
      where: { id, organizationId: org.id, deletedAt: null },
      include: { history: { orderBy: { createdAt: 'asc' } }, platforms: true },
    });
    if (!c) throw new DomainError('NOT_FOUND', 'Campanha não encontrada', 404);
    const cur = await this.db.campaignVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
    const sub = c.submittedVersionId
      ? await this.db.campaignVersion.findUnique({ where: { id: c.submittedVersionId } })
      : null;
    const lastDecision = await this.db.approval.findFirst({
      where: { campaignId: id },
      orderBy: { createdAt: 'desc' },
    });
    const intent = await this.db.paymentIntent.findFirst({
      where: { campaignId: id },
      orderBy: { createdAt: 'desc' },
    });
    const objects = await this.db.externalCampaignObject.findMany({
      where: { campaignId: id },
      select: { objectType: true, isMock: true, effectiveStatus: true },
    });
    const reservation = await this.db.reservation.findFirst({
      where: { campaignId: id },
      orderBy: { createdAt: 'desc' },
    });
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      statusLabel: CampaignStatusLabels[c.status as keyof typeof CampaignStatusLabels],
      provider: c.provider,
      draft: cur.data,
      submitted: sub
        ? {
            versionId: sub.id,
            version: sub.version,
            data: sub.data,
            days: sub.days,
            dailyMinor: n(sub.dailyMinor),
            mediaMinor: n(sub.mediaMinor),
            feeMinor: n(sub.feeMinor),
            taxMinor: n(sub.taxMinor),
            totalMinor: n(sub.totalMinor),
          }
        : null,
      timeline: c.history.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        label: CampaignStatusLabels[h.toStatus as keyof typeof CampaignStatusLabels],
        actor: h.actorType,
        reason:
          h.actorType === 'ADMIN' || h.actorType === 'WORKER' || h.actorType === 'SYSTEM' ? h.reason : null,
        at: h.createdAt,
      })),
      lastDecision: lastDecision
        ? { decision: lastDecision.decision, reason: lastDecision.reason, at: lastDecision.createdAt }
        : null,
      payment: serializeIntent(intent),
      reservation: reservation
        ? {
            amountMinor: n(reservation.amountMinor),
            consumedMinor: n(reservation.consumedMinor),
            releasedMinor: n(reservation.releasedMinor),
            status: reservation.status,
          }
        : null,
      platform: c.platforms.map((p) => ({
        provider: p.provider,
        externalStatus: p.externalStatus,
        reviewStatus: p.externalReviewStatus,
        issues: p.externalIssues,
        lastSyncAt: p.lastSyncAt,
      })),
      external: { objects: objects.length, mock: objects.some((o) => o.isMock) },
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      createdAt: c.createdAt,
    };
  }

  @Patch(':id')
  async autosave(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Param('id') id: string,
    @Body(Z(campaignDraftSchema.partial())) body: any,
  ) {
    const d = await updateDraft(this.db, {
      organizationId: org.id,
      campaignId: id,
      userId: u.id,
      patch: body,
    });
    return { ok: true, draft: d, savedAt: new Date() };
  }

  @Post(':id/submit')
  @HttpCode(200)
  async submit(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Param('id') id: string,
    @Body(Z(submitCampaignSchema)) body: any,
  ) {
    if (!u.emailVerified)
      throw new DomainError('EMAIL_UNVERIFIED', 'Confirme o seu e-mail antes de enviar campanhas', 403);
    if (org.role === 'COLLABORATOR')
      throw new DomainError('ROLE', 'Apenas proprietário ou administrador podem pagar e enviar', 403);
    const r = await submitCampaign(
      this.db,
      {
        organizationId: org.id,
        campaignId: id,
        userId: u.id,
        expectedTotalMinor: body.expectedTotalMinor,
        paymentMethod: body.paymentMethod,
        idempotencyKey: body.idempotencyKey,
      },
      (tx, amountMinor, versionId) =>
        createPaymentIntentTx(tx, this.payments, {
          organizationId: org.id,
          userId: u.id,
          purpose: 'CAMPAIGN',
          amountMinor,
          method: body.paymentMethod,
          phoneNumber: body.phoneNumber,
          idempotencyKey: body.idempotencyKey,
          campaignId: id,
          campaignVersionId: versionId,
        }),
    );
    let payment = null;
    if (r.paymentIntentId)
      payment = serializeIntent(
        await dispatchCharge(this.db, this.payments, r.paymentIntentId, body.phoneNumber),
      );
    return { ...r, payment, statusLabel: CampaignStatusLabels[r.status] };
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Param('id') id: string) {
    await pauseCampaign(
      { db: this.db, adapters: this.adapters },
      {
        campaignId: id,
        organizationId: org.id,
        actor: 'CLIENT',
        userId: u.id,
        reason: 'Pausa solicitada pelo cliente',
      },
    );
    return { ok: true };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Param('id') id: string) {
    await cancelCampaign(this.db, {
      campaignId: id,
      organizationId: org.id,
      actor: 'CLIENT',
      userId: u.id,
      reason: 'Cancelada pelo cliente',
    });
    return { ok: true };
  }

  @Post(':id/duplicate')
  async duplicate(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const c = await duplicateCampaign(this.db, { organizationId: org.id, campaignId: id, userId: u.id });
    return { id: c.id };
  }

  /** Reactivação de campanha pausada: pedido para a equipa (sem alterações materiais). */
  @Post(':id/request-reactivation')
  @HttpCode(200)
  async reactivation(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const c = await this.db.campaign.findFirst({ where: { id, organizationId: org.id } });
    if (!c || c.status !== 'PAUSADA')
      throw new DomainError('INVALID_STATE', 'Só campanhas pausadas podem ser reactivadas', 409);
    await this.db.$transaction(async (tx) => {
      await tx.campaignStatusHistory.create({
        data: {
          campaignId: id,
          fromStatus: 'PAUSADA',
          toStatus: 'PAUSADA',
          actorType: 'CLIENT',
          actorId: u.id,
          reason: 'Reactivação solicitada',
        },
      });
      await notify(tx, {
        audience: 'ADMIN',
        type: 'admin.campaign.reactivation',
        title: 'Pedido de reactivação',
        body: c.name,
        link: `/admin/campanhas/${id}`,
      });
    });
    return { ok: true };
  }

  @Get(':id/metrics')
  async metrics(@CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const c = await this.db.campaign.findFirst({ where: { id, organizationId: org.id } });
    if (!c) throw new DomainError('NOT_FOUND', 'Campanha não encontrada', 404);
    const rows = await this.db.metricsDaily.findMany({ where: { campaignId: id }, orderBy: { date: 'asc' } });
    const p = await this.db.campaignPlatform.findFirst({ where: { campaignId: id } });
    return {
      lastSyncAt: p?.lastSyncAt ?? null,
      mock: rows.some((r) => r.isMock),
      rows: rows.map((r) => ({
        date: r.date.toISOString().slice(0, 10),
        provider: r.provider,
        currency: r.currency,
        spendMinor: n(r.spendMinor),
        impressions: n(r.impressions),
        reach: n(r.reach),
        clicks: n(r.clicks),
        leads: r.leads,
        conversations: r.conversations,
      })),
      note: 'O alcance é reportado por dia e por plataforma; não é somado como pessoas únicas.',
    };
  }
}
