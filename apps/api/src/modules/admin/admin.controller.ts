import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { AppConfig, metaBusinessConfig } from '@pm2/config';
import {
  CampaignStatusLabels,
  InternalRoles,
  adAccountMapSchema,
  adjustmentSchema,
  adminDecisionSchema,
  audienceApplyAngolaSchema,
  audiencePerformanceQuerySchema,
  audienceTemplateUpsertSchema,
  businessAssociationReviewSchema,
  feeRuleSchema,
  fxQuoteSchema,
  killSwitchSchema,
  DEFAULT_REFUND_POLICY,
  SettlementCaseLabels,
  refundPolicyUpdateSchema,
} from '@pm2/contracts';
import { n } from '@pm2/database';
import {
  AdapterFactory,
  DomainError,
  StorageDriver,
  adjust,
  approveCampaign,
  audit,
  audiencePerformance,
  buildAudiencePayload,
  cancelCampaign,
  enqueueOutbox,
  reconcileCampaign,
  getRefundPolicy,
  getKillSwitch,
  materialDiff,
  pauseAllRunning,
  pauseCampaign,
  reconcileWallet,
  rejectCampaign,
  requestChanges,
  resumeCampaign,
  reviewBusinessAssociation,
  unbalancedEntries,
  verifyAndSettle,
} from '@pm2/domain';
import { PaymentProvider } from '@pm2/integrations';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { ADAPTERS, APP_CONFIG, PAYMENT_PROVIDER, STORAGE } from '../../common/tokens';
import { Z } from '../../common/zod.pipe';
import { integrationStatus } from '../integrations/integrations.controller';

const ADJ_APPROVAL_THRESHOLD = 100_000_00; // ajustes acima de 100.000 Kz exigem segundo aprovador

@ApiTags('admin')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    @Inject(ADAPTERS) private readonly adapters: AdapterFactory,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  // ───────── Dashboard executivo ─────────
  @RequirePermissions('admin.dashboard.read')
  @Get('dashboard')
  async dashboard() {
    const [orgs, byStatus, revenue, media, reserved, pendingPay, errors, interventions] = await Promise.all([
      this.db.organization.count({ where: { deletedAt: null } }),
      this.db.campaign.groupBy({ by: ['status'], _count: true, where: { deletedAt: null } }),
      this.db.$queryRaw<
        { s: bigint | null }[]
      >`SELECT SUM(l.amount_minor) s FROM ledger_lines l JOIN ledger_accounts a ON a.id=l.account_id WHERE a.scope_key='SYSTEM' AND a.code='FEE_REVENUE'`,
      this.db.$queryRaw<
        { s: bigint | null }[]
      >`SELECT SUM(l.amount_minor) s FROM ledger_lines l JOIN ledger_accounts a ON a.id=l.account_id WHERE a.scope_key='SYSTEM' AND a.code='MEDIA_PAYABLE'`,
      this.db.wallet.aggregate({ _sum: { cachedReservedMinor: true } }),
      this.db.paymentIntent.count({ where: { status: { in: ['PENDING', 'UNKNOWN', 'MISMATCH'] } } }),
      this.db.campaign.count({ where: { status: 'ERRO_PUBLICACAO' } }),
      this.db.publicationJob.count({ where: { status: 'NEEDS_INTERVENTION' } }),
    ]);
    const spend = await this.db.metricsDaily.aggregate({
      _sum: { spendMinor: true },
      where: { isMock: false },
    });
    const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
    return {
      organizations: orgs,
      campaigns: Object.fromEntries(byStatus.map((b) => [b.status, b._count])),
      pendingApproval: count('AGUARDANDO_APROVACAO'),
      active: count('ACTIVA'),
      revenueFeeMinor: 0 - Number(revenue[0]?.s ?? 0) || 0,
      mediaConsumedMinor: 0 - Number(media[0]?.s ?? 0) || 0,
      reservedMinor: n(reserved._sum.cachedReservedMinor),
      externalSpendRealMinor: n(spend._sum.spendMinor),
      pendingPayments: pendingPay,
      publicationErrors: errors,
      interventions,
      killSwitch: await getKillSwitch(this.db),
    };
  }

  // ───────── Fila de campanhas ─────────
  @RequirePermissions('campaign.review.read')
  @Get('campaigns')
  async queue(@Query('status') status?: string, @Query('q') q?: string) {
    const rows = await this.db.campaign.findMany({
      where: {
        deletedAt: null,
        ...(status ? { status: String(status) } : {}),
        ...(q ? { name: { contains: String(q).slice(0, 80) } } : {}),
      },
      include: { organization: { select: { name: true, verificationStatus: true } } },
      orderBy: [{ submittedAt: 'asc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const vs = await this.db.campaignVersion.findMany({
      where: { id: { in: rows.map((r) => r.submittedVersionId).filter(Boolean) as string[] } },
    });
    return rows.map((c) => {
      const v = vs.find((x) => x.id === c.submittedVersionId);
      const a = (v?.audiencePayload ?? {}) as any;
      return {
        id: c.id,
        name: c.name,
        organization: c.organization.name,
        status: c.status,
        statusLabel: CampaignStatusLabels[c.status as keyof typeof CampaignStatusLabels],
        provider: c.provider,
        totalMinor: v ? n(v.totalMinor) : null,
        submittedAt: c.submittedAt,
        specialReview: !!a.requiresSpecialReview,
      };
    });
  }

  @RequirePermissions('campaign.review.read')
  @Get('campaigns/:id')
  async campaign(@Param('id') id: string) {
    const c = await this.db.campaign.findUnique({
      where: { id },
      include: {
        organization: { include: { profile: true } },
        history: { orderBy: { createdAt: 'asc' } },
        approvals: { orderBy: { createdAt: 'asc' } },
        platforms: true,
      },
    });
    if (!c) throw new DomainError('NOT_FOUND', 'Campanha não encontrada', 404);
    const versions = await this.db.campaignVersion.findMany({
      where: { campaignId: id },
      orderBy: { version: 'asc' },
    });
    const sub = versions.find((v) => v.id === c.submittedVersionId);
    const prevSubmitted = c.approvals.length
      ? versions.find(
          (v) => v.id === c.approvals[c.approvals.length - 1].campaignVersionId && v.id !== sub?.id,
        )
      : undefined;
    const reservation = sub
      ? await this.db.reservation.findFirst({ where: { campaignVersionId: sub.id } })
      : null;
    const intent = await this.db.paymentIntent.findFirst({
      where: { campaignId: id },
      orderBy: { createdAt: 'desc' },
    });
    const assignment = await this.db.accountAssignment.findFirst({
      where: { organizationId: c.organizationId, provider: c.provider, endedAt: null },
      include: { adAccount: true },
    });
    const assets = await this.db.platformAsset.findMany({
      where: { organizationId: c.organizationId, provider: c.provider },
    });
    const jobs = await this.db.publicationJob.findMany({
      where: { campaignId: id },
      orderBy: { createdAt: 'desc' },
    });
    const objects = await this.db.externalCampaignObject.findMany({ where: { campaignId: id } });
    const d = (sub?.data ?? {}) as any;
    const creative = d.creativeId ? await this.db.creative.findUnique({ where: { id: d.creativeId } }) : null;
    const checks = [
      { key: 'profile', ok: !!c.organization.profile, label: 'Perfil do negócio completo' },
      {
        key: 'reservation',
        ok:
          !!reservation &&
          reservation.status === 'ACTIVE' &&
          n(reservation.amountMinor) >= n(sub?.totalMinor),
        label: 'Reserva confirmada cobre o total',
      },
      {
        key: 'account',
        ok: !!assignment && assignment.adAccount.healthStatus !== 'ERROR',
        label: 'Conta publicitária mapeada e saudável',
      },
      {
        key: 'page',
        ok: assets.some((a) => a.type === 'FB_PAGE' && a.status === 'AUTHORIZED'),
        label: 'Página autorizada',
      },
      {
        key: 'instagram',
        // Posicionamento automático: sem Instagram autorizado, o anúncio é veiculado apenas no Facebook.
        ok: true,
        label: assets.some((a) => a.type === 'IG_ACCOUNT' && a.status === 'AUTHORIZED')
          ? 'Instagram autorizado (Facebook + Instagram)'
          : 'Sem Instagram autorizado: veiculação apenas no Facebook',
      },
      {
        key: 'regulated',
        ok: !(sub?.audiencePayload as any)?.requiresSpecialReview,
        label: 'Sem categoria especial (caso contrário, revisão especial)',
      },
      { key: 'org', ok: c.organization.status === 'ACTIVE', label: 'Organização activa' },
    ];
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      statusLabel: CampaignStatusLabels[c.status as keyof typeof CampaignStatusLabels],
      provider: c.provider,
      organization: {
        id: c.organizationId,
        name: c.organization.name,
        status: c.organization.status,
        verificationStatus: c.organization.verificationStatus,
        profile: c.organization.profile,
      },
      submitted: sub
        ? {
            versionId: sub.id,
            version: sub.version,
            data: sub.data,
            audience: sub.audiencePayload,
            days: sub.days,
            dailyMinor: n(sub.dailyMinor),
            mediaMinor: n(sub.mediaMinor),
            feeMinor: n(sub.feeMinor),
            taxMinor: n(sub.taxMinor),
            totalMinor: n(sub.totalMinor),
            feeRuleVersion: sub.feeRuleVersion,
          }
        : null,
      diffFromPrevious: sub && prevSubmitted ? materialDiff(prevSubmitted.data as any, sub.data as any) : [],
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        createdAt: v.createdAt,
        totalMinor: v.totalMinor ? n(v.totalMinor) : null,
      })),
      creative: creative
        ? {
            id: creative.id,
            type: creative.type,
            name: creative.name,
            width: creative.width,
            height: creative.height,
            url: `/api/admin/creatives/${creative.id}/file`,
          }
        : null,
      reservation: reservation
        ? {
            id: reservation.id,
            amountMinor: n(reservation.amountMinor),
            consumedMinor: n(reservation.consumedMinor),
            releasedMinor: n(reservation.releasedMinor),
            refundedMinor: n(reservation.refundedMinor),
            status: reservation.status,
          }
        : null,
      settlements: (await this.db.campaignSettlement.findMany({ where: { campaignId: id } })).map(
        serializeSettlement,
      ),
      payment: intent
        ? {
            id: intent.id,
            status: intent.status,
            method: intent.method,
            amountMinor: n(intent.amountMinor),
            environment: intent.environment,
          }
        : null,
      account: assignment
        ? {
            id: assignment.adAccount.id,
            name: assignment.adAccount.name,
            externalId: assignment.adAccount.externalId,
            currency: assignment.adAccount.currency,
            health: assignment.adAccount.healthStatus,
          }
        : null,
      checks,
      approvals: c.approvals.map((a) => ({
        id: a.id,
        decision: a.decision,
        reason: a.reason,
        internalNote: a.internalNote,
        versionId: a.campaignVersionId,
        at: a.createdAt,
        invalidatedAt: a.invalidatedAt,
        invalidReason: a.invalidReason,
      })),
      timeline: c.history.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        actor: h.actorType,
        actorId: h.actorId,
        reason: h.reason,
        at: h.createdAt,
      })),
      jobs: jobs.map((j) => ({
        id: j.id,
        status: j.status,
        step: j.step,
        attempts: j.attempts,
        lastError: j.lastError,
        nextRunAt: j.nextRunAt,
      })),
      externalObjects: objects.map((o) => ({
        type: o.objectType,
        externalId: o.externalId,
        status: o.effectiveStatus ?? o.configuredStatus,
        mock: o.isMock,
      })),
      platform: c.platforms,
    };
  }

  @RequirePermissions('campaign.review.read')
  @Get('creatives/:id/file')
  async creativeFile(@Param('id') id: string, @Res() res: Response) {
    const c = await this.db.creative.findUnique({ where: { id } });
    if (!c) throw new DomainError('NOT_FOUND', 'Criativo não encontrado', 404);
    if (this.storage.signedUrl) return res.redirect(302, await this.storage.signedUrl(c.storageKey, 300));
    res.setHeader('Content-Type', c.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.end(await this.storage.get(c.storageKey));
  }

  @RequirePermissions('campaign.approve')
  @HttpCode(200)
  @Post('campaigns/:id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(Z(adminDecisionSchema)) b: any) {
    return approveCampaign(this.db, {
      campaignId: id,
      versionId: b.versionId,
      adminId: u.id,
      internalNote: b.internalNote,
    });
  }

  @RequirePermissions('campaign.request_changes')
  @HttpCode(200)
  @Post('campaigns/:id/request-changes')
  async changes(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(Z(adminDecisionSchema)) b: any) {
    await requestChanges(this.db, {
      campaignId: id,
      versionId: b.versionId,
      adminId: u.id,
      reason: b.reason ?? '',
    });
    return { ok: true };
  }

  @RequirePermissions('campaign.reject')
  @HttpCode(200)
  @Post('campaigns/:id/reject')
  async reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(Z(adminDecisionSchema)) b: any) {
    await rejectCampaign(this.db, {
      campaignId: id,
      versionId: b.versionId,
      adminId: u.id,
      reason: b.reason ?? '',
    });
    return { ok: true };
  }

  @RequirePermissions('campaign.pause')
  @HttpCode(200)
  @Post('campaigns/:id/pause')
  async pause(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await pauseCampaign(
      { db: this.db, adapters: this.adapters },
      { campaignId: id, actor: 'ADMIN', userId: u.id, reason: 'Pausa administrativa' },
    );
    return { ok: true };
  }

  @RequirePermissions('campaign.pause')
  @HttpCode(200)
  @Post('campaigns/:id/resume')
  async resume(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await resumeCampaign(
      { db: this.db, adapters: this.adapters, config: this.cfg },
      { campaignId: id, adminId: u.id },
    );
    return { ok: true };
  }

  @RequirePermissions('campaign.cancel')
  @HttpCode(200)
  @Post('campaigns/:id/cancel')
  async cancel(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() b: { reason?: string; technicalFailure?: boolean },
  ) {
    const r = await cancelCampaign(
      this.db,
      {
        campaignId: id,
        actor: 'ADMIN',
        userId: u.id,
        reason: String(b?.reason ?? 'Cancelada pela administração').slice(0, 500),
        technicalFailure: b?.technicalFailure === true,
      },
      this.adapters,
    );
    return { ok: true, ...r };
  }

  /** Reprocessar publicação após correcção: reabre o MESMO job (idempotente, reconcilia objectos existentes). */
  @RequirePermissions('campaign.reprocess')
  @HttpCode(200)
  @Post('campaigns/:id/reprocess')
  async reprocess(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const job = await this.db.publicationJob.findFirst({
      where: { campaignId: id, status: { in: ['NEEDS_INTERVENTION', 'FAILED_RETRYABLE'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (!job) throw new DomainError('NO_JOB', 'Sem publicação a reprocessar', 409);
    await this.db.$transaction(async (tx) => {
      const c = await tx.campaign.findUniqueOrThrow({ where: { id } });
      if (c.status === 'ERRO_PUBLICACAO') {
        await tx.campaign.update({ where: { id }, data: { status: 'APROVADA' } });
        await tx.campaignStatusHistory.create({
          data: {
            campaignId: id,
            fromStatus: 'ERRO_PUBLICACAO',
            toStatus: 'APROVADA',
            actorType: 'ADMIN',
            actorId: u.id,
            reason: 'Reprocessamento',
          },
        });
      }
      await tx.publicationJob.update({
        where: { id: job.id },
        data: { status: 'PENDING', nextRunAt: new Date(), lastError: null },
      });
      await enqueueOutbox(tx, 'publication.requested', `publication:${job.id}:reprocess:${Date.now()}`, {
        jobId: job.id,
      });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'campaign.reprocess',
        targetType: 'campaign',
        targetId: id,
        data: { jobId: job.id },
      });
    });
    return { ok: true, jobId: job.id };
  }

  @RequirePermissions('finance.adjust')
  @HttpCode(200)
  @Post('campaigns/:id/reconcile')
  async reconcile(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    // Mesmas regras do worker: prazo de reporte + leitura final do gasto externo antes de qualquer devolução.
    return reconcileCampaign({ db: this.db, adapters: this.adapters }, id, u.id);
  }

  // ───────── Contas publicitárias ─────────
  @RequirePermissions('accounts.read')
  @Get('accounts')
  async accounts() {
    const accs = await this.db.adAccount.findMany({
      include: { assignments: { where: { endedAt: null } } },
      orderBy: { createdAt: 'desc' },
    });
    const orgs = await this.db.organization.findMany({
      where: { id: { in: accs.flatMap((a) => a.assignments.map((x) => x.organizationId)) } },
      select: { id: true, name: true },
    });
    return accs.map((a) => ({
      id: a.id,
      provider: a.provider,
      externalId: a.externalId,
      name: a.name,
      currency: a.currency,
      timezone: a.timezone,
      status: a.status,
      health: a.healthStatus,
      healthDetail: a.healthDetail,
      lastHealthCheckAt: a.lastHealthCheckAt,
      billing: a.billingInfo,
      organizations: a.assignments.map((x) => orgs.find((o) => o.id === x.organizationId)),
      // Conta inicial (META_AD_ACCOUNT_ID): apenas destacada; a atribuição continua manual e multi-conta.
      isInitial:
        a.provider === 'META' &&
        !!metaBusinessConfig(this.cfg).initialAdAccountId &&
        a.externalId.replace(/^act_/, '') ===
          metaBusinessConfig(this.cfg).initialAdAccountId!.replace(/^act_/, ''),
    }));
  }

  @RequirePermissions('accounts.manage')
  @HttpCode(200)
  @Post('accounts/discover')
  async discover(@CurrentUser() u: AuthUser, @Body() b: { provider?: string }) {
    const provider = (b?.provider ?? 'META').toUpperCase();
    const adapter = this.adapters(provider);
    const found = await adapter.discoverAccounts();
    for (const a of found) {
      await this.db.adAccount.upsert({
        where: { provider_externalId: { provider, externalId: a.externalId } },
        update: {
          name: a.name,
          currency: a.currency,
          timezone: a.timezone,
          status: a.status,
          billingInfo: (a.billing as any) ?? undefined,
          lastHealthCheckAt: new Date(),
          healthStatus: a.status === '1' ? 'OK' : 'WARNING',
        },
        create: {
          provider,
          externalId: a.externalId,
          name: a.name,
          currency: a.currency,
          timezone: a.timezone,
          status: a.status,
          billingInfo: (a.billing as any) ?? undefined,
          importedById: u.id,
          lastHealthCheckAt: new Date(),
          healthStatus: a.status === '1' ? 'OK' : 'WARNING',
        },
      });
    }
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'accounts.discover',
        data: { provider, count: found.length, mode: adapter.mode },
      }),
    );
    return { imported: found.length, mode: adapter.mode };
  }

  /** Mapeia organização → conta (uma conta activa por fornecedor; contas separadas por anunciante). */
  @RequirePermissions('accounts.manage')
  @HttpCode(200)
  @Post('accounts/map')
  async map(
    @CurrentUser() u: AuthUser,
    @Body(Z(adAccountMapSchema)) b: { organizationId: string; adAccountId: string },
  ) {
    const acc = await this.db.adAccount.findUniqueOrThrow({ where: { id: b.adAccountId } });
    await this.db.organization.findUniqueOrThrow({ where: { id: b.organizationId } });
    const shared = await this.db.accountAssignment.findFirst({
      where: { adAccountId: acc.id, endedAt: null, organizationId: { not: b.organizationId } },
    });
    if (shared)
      throw new DomainError(
        'ACCOUNT_SHARED',
        'Esta conta já está atribuída a outro anunciante. Use contas separadas por anunciante.',
        409,
      );
    await this.db.$transaction(async (tx) => {
      await tx.accountAssignment.updateMany({
        where: { organizationId: b.organizationId, provider: acc.provider, endedAt: null },
        data: { endedAt: new Date(), activeKey: null },
      });
      await tx.accountAssignment.create({
        data: {
          organizationId: b.organizationId,
          adAccountId: acc.id,
          provider: acc.provider,
          activeKey: `${b.organizationId}:${acc.provider}`,
          assignedById: u.id,
        },
      });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        organizationId: b.organizationId,
        action: 'accounts.map',
        targetType: 'ad_account',
        targetId: acc.id,
      });
    });
    return { ok: true };
  }

  // ───────── Organizações e utilizadores ─────────
  @RequirePermissions('organizations.read')
  @Get('organizations')
  async organizations(@Query('q') q?: string) {
    const rows = await this.db.organization.findMany({
      where: { deletedAt: null, ...(q ? { name: { contains: String(q).slice(0, 80) } } : {}) },
      include: { profile: true, wallet: true, _count: { select: { campaigns: true, memberships: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((o) => ({
      id: o.id,
      name: o.name,
      status: o.status,
      verificationStatus: o.verificationStatus,
      businessType: o.profile?.businessTypeSlug ?? null,
      needsReview: o.profile?.needsReview ?? false,
      province: o.profile?.province ?? null,
      availableMinor: n(o.wallet?.cachedAvailableMinor),
      reservedMinor: n(o.wallet?.cachedReservedMinor),
      campaigns: o._count.campaigns,
      members: o._count.memberships,
      createdAt: o.createdAt,
    }));
  }

  @RequirePermissions('organizations.manage')
  @HttpCode(200)
  @Post('organizations/:id/status')
  async orgStatus(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(
      Z(
        z.object({
          status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
          verificationStatus: z.enum(['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED']).optional(),
          reason: z.string().trim().min(3).max(500),
        }),
      ),
    )
    b: any,
  ) {
    await this.db.organization.update({
      where: { id },
      data: {
        ...(b.status ? { status: b.status } : {}),
        ...(b.verificationStatus ? { verificationStatus: b.verificationStatus } : {}),
      },
    });
    await this.db.$transaction((tx) =>
      audit(tx, { actorType: 'ADMIN', actorUserId: u.id, organizationId: id, action: 'org.status', data: b }),
    );
    return { ok: true };
  }

  @RequirePermissions('users.read')
  @Get('users')
  async users(@Query('internal') internal?: string) {
    const rows = await this.db.user.findMany({
      where: { deletedAt: null, ...(internal === '1' ? { roles: { some: {} } } : {}) },
      include: { roles: { include: { role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      status: u.status,
      emailVerified: !!u.emailVerifiedAt,
      mfaEnabled: !!u.mfaEnabledAt,
      roles: u.roles.map((r) => r.role.key),
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
    }));
  }

  @RequirePermissions('users.manage')
  @HttpCode(200)
  @Post('users/:id/roles')
  async setRoles(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(Z(z.object({ roles: z.array(z.enum(InternalRoles)) }))) b: { roles: string[] },
  ) {
    if (id === u.id && !b.roles.includes('SUPER_ADMIN') && u.internalRoles.includes('SUPER_ADMIN'))
      throw new DomainError(
        'SELF_DEMOTE',
        'Não pode retirar o seu próprio papel de Super Administrador',
        409,
      );
    const roles = await this.db.role.findMany({ where: { key: { in: b.roles } } });
    await this.db.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: id } });
      for (const r of roles)
        await tx.userRole.create({ data: { userId: id, roleId: r.id, grantedBy: u.id } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { mfaVerified: false } });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'users.roles',
        targetType: 'user',
        targetId: id,
        data: { roles: b.roles },
      });
    });
    return { ok: true };
  }

  @RequirePermissions('users.manage')
  @HttpCode(200)
  @Post('users/:id/status')
  async userStatus(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(Z(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) }))) b: { status: string },
  ) {
    if (id === u.id) throw new DomainError('SELF', 'Não pode suspender-se a si próprio', 409);
    await this.db.user.update({ where: { id }, data: { status: b.status } });
    if (b.status === 'SUSPENDED')
      await this.db.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'users.status',
        targetType: 'user',
        targetId: id,
        data: b,
      }),
    );
    return { ok: true };
  }

  // ───────── Financeiro ─────────
  @RequirePermissions('finance.read')
  @Get('finance/payments')
  async payments(@Query('status') status?: string) {
    const rows = await this.db.paymentIntent.findMany({
      where: status ? { status: String(status) } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((i) => ({
      id: i.id,
      organizationId: i.organizationId,
      purpose: i.purpose,
      status: i.status,
      method: i.method,
      provider: i.provider,
      environment: i.environment,
      amountMinor: n(i.amountMinor),
      merchantTransactionId: i.merchantTransactionId,
      providerChargeId: i.providerChargeId,
      lastError: i.lastError,
      createdAt: i.createdAt,
      confirmedAt: i.confirmedAt,
    }));
  }

  @RequirePermissions('finance.read')
  @Get('finance/payments/:id')
  async payment(@Param('id') id: string) {
    const i = await this.db.paymentIntent.findUniqueOrThrow({
      where: { id },
      include: { transactions: { orderBy: { createdAt: 'asc' } } },
    });
    const hooks = await this.db.webhookEvent.findMany({ where: { paymentIntentId: id } });
    return { ...i, amountMinor: n(i.amountMinor), webhooks: hooks };
  }

  /** Re-verificação servidor-servidor (ex.: após MISMATCH corrigido pelo fornecedor). */
  @RequirePermissions('finance.adjust')
  @HttpCode(200)
  @Post('finance/payments/:id/verify')
  async verify(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const i = await this.db.paymentIntent.findUniqueOrThrow({ where: { id } });
    if (i.status === 'MISMATCH')
      await this.db.paymentIntent.update({ where: { id }, data: { status: 'PENDING' } });
    return { outcome: await verifyAndSettle(this.db, this.provider, id, 'MANUAL', u.id) };
  }

  @RequirePermissions('finance.read')
  @Get('finance/ledger')
  async ledger(@Query('organizationId') organizationId?: string) {
    const rows = await this.db.ledgerEntry.findMany({
      where: organizationId ? { organizationId: String(organizationId) } : {},
      include: { lines: { include: { account: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((e) => ({
      id: e.id,
      type: e.type,
      organizationId: e.organizationId,
      description: e.description,
      referenceType: e.referenceType,
      referenceId: e.referenceId,
      createdById: e.createdById,
      approvedById: e.approvedById,
      createdAt: e.createdAt,
      lines: e.lines.map((l) => ({
        account: `${l.account.scopeKey === 'SYSTEM' ? 'SYSTEM' : 'ORG'}:${l.account.code}`,
        amountMinor: n(l.amountMinor),
      })),
    }));
  }

  @RequirePermissions('finance.read')
  @Get('finance/reconciliation')
  async reconciliation() {
    const wallets = await this.db.wallet.findMany({ select: { organizationId: true } });
    const drift = [];
    for (const w of wallets) {
      const r = await reconcileWallet(this.db, w.organizationId);
      if (r.drift) drift.push(r);
    }
    const mismatched = await this.db.paymentIntent.findMany({ where: { status: 'MISMATCH' }, take: 100 });
    const stale = await this.db.paymentIntent.findMany({
      where: {
        status: { in: ['PENDING', 'UNKNOWN'] },
        createdAt: { lt: new Date(Date.now() - 24 * 3600_000) },
      },
      take: 100,
    });
    return {
      walletsChecked: wallets.length,
      drift,
      unbalancedEntries: await unbalancedEntries(this.db),
      mismatchedPayments: mismatched.map((i) => ({
        id: i.id,
        merchantTransactionId: i.merchantTransactionId,
        amountMinor: n(i.amountMinor),
        lastError: i.lastError,
      })),
      stalePayments: stale.map((i) => ({
        id: i.id,
        merchantTransactionId: i.merchantTransactionId,
        status: i.status,
        createdAt: i.createdAt,
      })),
      failedWebhooks: await this.db.webhookEvent.count({ where: { status: 'FAILED' } }),
    };
  }

  /** Ajuste com motivo; acima do limiar exige aprovação de um segundo utilizador financeiro. */
  @RequirePermissions('finance.adjust')
  @Post('finance/adjustments')
  async adjustment(@CurrentUser() u: AuthUser, @Body(Z(adjustmentSchema)) b: any) {
    if (Math.abs(b.amountMinor) > ADJ_APPROVAL_THRESHOLD) {
      const key = `adjustment_request:${b.idempotencyKey}`;
      await this.db.platformSetting.upsert({
        where: { key },
        update: {},
        create: {
          key,
          value: { ...b, requestedBy: u.id, requestedAt: new Date().toISOString(), status: 'PENDING' },
        },
      });
      await this.db.$transaction((tx) =>
        audit(tx, {
          actorType: 'ADMIN',
          actorUserId: u.id,
          organizationId: b.organizationId,
          action: 'finance.adjustment_requested',
          data: b,
        }),
      );
      return { status: 'PENDING_APPROVAL', requestKey: b.idempotencyKey };
    }
    await this.db.$transaction(async (tx) => {
      await adjust(tx, {
        organizationId: b.organizationId,
        amountMinor: b.amountMinor,
        reason: b.reason,
        key: `adjustment:${b.idempotencyKey}`,
        createdById: u.id,
      });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        organizationId: b.organizationId,
        action: 'finance.adjustment',
        data: b,
      });
    });
    return { status: 'APPLIED' };
  }

  @RequirePermissions('finance.approve_adjustment')
  @HttpCode(200)
  @Post('finance/adjustments/:key/approve')
  async approveAdjustment(@CurrentUser() u: AuthUser, @Param('key') key: string) {
    const s = await this.db.platformSetting.findUnique({ where: { key: `adjustment_request:${key}` } });
    const req = s?.value as any;
    if (!req || req.status !== 'PENDING')
      throw new DomainError('NOT_FOUND', 'Pedido de ajuste inexistente ou já tratado', 404);
    if (req.requestedBy === u.id)
      throw new DomainError('FOUR_EYES', 'O aprovador deve ser diferente de quem pediu o ajuste', 403);
    await this.db.$transaction(async (tx) => {
      await adjust(tx, {
        organizationId: req.organizationId,
        amountMinor: req.amountMinor,
        reason: req.reason,
        key: `adjustment:${key}`,
        createdById: req.requestedBy,
        approvedById: u.id,
      });
      await tx.platformSetting.update({
        where: { key: `adjustment_request:${key}` },
        data: { value: { ...req, status: 'APPROVED', approvedBy: u.id } },
      });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        organizationId: req.organizationId,
        action: 'finance.adjustment_approved',
        data: { key },
      });
    });
    return { status: 'APPLIED' };
  }

  @RequirePermissions('finance.read')
  @Get('finance/adjustments')
  async adjustments() {
    const rows = await this.db.platformSetting.findMany({
      where: { key: { startsWith: 'adjustment_request:' } },
    });
    return rows.map((r) => ({ key: r.key.replace('adjustment_request:', ''), ...(r.value as any) }));
  }

  @RequirePermissions('finance.read')
  @Get('finance/fx')
  async fx() {
    return (await this.db.fxQuote.findMany({ orderBy: { createdAt: 'desc' }, take: 50 })).map((f) => ({
      ...f,
      rate: (n(f.rateScaled) / 1_000_000).toFixed(6),
      rateScaled: n(f.rateScaled),
      valid: f.validUntil > new Date() && f.validFrom <= new Date(),
    }));
  }

  @RequirePermissions('finance.fx.manage')
  @Post('finance/fx')
  async addFx(@CurrentUser() u: AuthUser, @Body(Z(fxQuoteSchema)) b: any) {
    const [i, d = ''] = b.rate.split('.');
    const rateScaled = BigInt(i) * 1_000_000n + BigInt(d.padEnd(6, '0'));
    if (rateScaled <= 0n) throw new DomainError('VALIDATION', 'Taxa inválida', 422);
    const f = await this.db.fxQuote.create({
      data: {
        currency: b.currency.toUpperCase(),
        rateScaled,
        source: b.source,
        validFrom: new Date(),
        validUntil: new Date(Date.now() + b.validHours * 3600_000),
        createdById: u.id,
      },
    });
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'finance.fx_created',
        targetType: 'fx_quote',
        targetId: f.id,
        data: b,
      }),
    );
    return { id: f.id };
  }

  @RequirePermissions('finance.read')
  @Get('finance/fee-rules')
  async feeRules() {
    return (await this.db.feeRule.findMany({ orderBy: { version: 'desc' } })).map((r) => ({
      ...r,
      fixedFeeMinor: n(r.fixedFeeMinor),
      minDailyMinor: n(r.minDailyMinor),
      maxDailyMinor: n(r.maxDailyMinor),
    }));
  }

  // ───────── Política de devoluções e liquidações (FIN-3) ─────────
  @RequirePermissions('finance.read')
  @Get('finance/refund-policy')
  async refundPolicy() {
    const s = await this.db.platformSetting.findUnique({ where: { key: 'refund_policy' } });
    return {
      policy: await getRefundPolicy(this.db),
      defaults: DEFAULT_REFUND_POLICY,
      cases: SettlementCaseLabels,
      updatedAt: s?.updatedAt ?? null,
      updatedById: s?.updatedById ?? null,
    };
  }

  /** Altera a política para NOVAS reservas (as já pagas mantêm a política contratada, congelada na reserva). */
  @RequirePermissions('finance.fees.manage')
  @HttpCode(200)
  @Post('finance/refund-policy')
  async setRefundPolicy(@CurrentUser() u: AuthUser, @Body(Z(refundPolicyUpdateSchema)) b: any) {
    const before = await getRefundPolicy(this.db);
    await this.db.$transaction(async (tx) => {
      await tx.platformSetting.upsert({
        where: { key: 'refund_policy' },
        update: { value: b.policy, updatedById: u.id },
        create: { key: 'refund_policy', value: b.policy, updatedById: u.id },
      });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'finance.refund_policy_updated',
        targetType: 'platform_setting',
        targetId: 'refund_policy',
        data: { before, after: b.policy, reason: b.reason },
      });
    });
    return { policy: await getRefundPolicy(this.db) };
  }

  @RequirePermissions('finance.read')
  @Get('finance/settlements')
  async settlements(@Query('status') status?: string, @Query('campaignId') campaignId?: string) {
    const rows = await this.db.campaignSettlement.findMany({
      where: {
        ...(status ? { status: String(status).slice(0, 20) } : {}),
        ...(campaignId ? { campaignId: String(campaignId) } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(serializeSettlement);
  }

  /** Nova versão de regra de taxas (versionada; campanhas guardam a versão aplicada). */
  @RequirePermissions('finance.fees.manage')
  @Post('finance/fee-rules')
  async addFeeRule(@CurrentUser() u: AuthUser, @Body(Z(feeRuleSchema)) b: any) {
    if (b.minDailyMinor > b.maxDailyMinor)
      throw new DomainError('VALIDATION', 'Mínimo maior que o máximo', 422);
    if (this.cfg.isProduction && b.illustrative)
      throw new DomainError('VALIDATION', 'Regras ilustrativas não são permitidas em produção', 422);
    const last = await this.db.feeRule.findFirst({ orderBy: { version: 'desc' } });
    const r = await this.db.$transaction(async (tx) => {
      await tx.feeRule.updateMany({ where: { active: true }, data: { active: false } });
      const r = await tx.feeRule.create({
        data: {
          ...b,
          version: (last?.version ?? 0) + 1,
          active: true,
          fixedFeeMinor: BigInt(b.fixedFeeMinor),
          minDailyMinor: BigInt(b.minDailyMinor),
          maxDailyMinor: BigInt(b.maxDailyMinor),
          createdById: u.id,
        },
      });
      await audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'finance.fee_rule_created',
        targetType: 'fee_rule',
        targetId: r.id,
        data: b,
      });
      return r;
    });
    return { id: r.id, version: r.version };
  }

  @RequirePermissions('finance.read')
  @Get('finance/export.csv')
  async exportCsv(@Res() res: Response) {
    const rows = await this.db.ledgerEntry.findMany({
      include: { lines: { include: { account: true } } },
      orderBy: { createdAt: 'asc' },
      take: 50_000,
    });
    const out = ['data,lancamento,tipo,organizacao,conta,montante_kz,referencia'];
    for (const e of rows)
      for (const l of e.lines)
        out.push(
          [
            e.createdAt.toISOString(),
            e.id,
            e.type,
            e.organizationId ?? '',
            `${l.account.scopeKey === 'SYSTEM' ? 'SYSTEM' : 'ORG'}:${l.account.code}`,
            (n(l.amountMinor) / 100).toFixed(2),
            `${e.referenceType ?? ''}:${e.referenceId ?? ''}`,
          ].join(','),
        );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pm2-ledger.csv"');
    res.end(out.join('\n'));
  }

  // ───────── Públicos (PM Audience Engine) ─────────
  @RequirePermissions('audience.read')
  @Get('audiences')
  async audiences() {
    const rows = await this.db.audienceTemplate.findMany({
      orderBy: { name: 'asc' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    return rows.map((t) => ({
      id: t.id,
      slug: t.slug,
      name: t.name,
      category: t.category,
      status: t.status,
      currentVersionId: t.currentVersionId,
      latestVersion: t.versions[0]?.version ?? null,
      data: t.versions[0]?.data ?? null,
    }));
  }

  @RequirePermissions('audience.manage')
  @Post('audiences')
  async upsertAudience(@CurrentUser() u: AuthUser, @Body(Z(audienceTemplateUpsertSchema)) b: any) {
    const t = await this.db.audienceTemplate.upsert({
      where: { slug: b.slug },
      update: { name: b.name, category: b.category },
      create: { slug: b.slug, name: b.name, category: b.category, status: 'DRAFT' },
    });
    const last = await this.db.audienceTemplateVersion.findFirst({
      where: { templateId: t.id },
      orderBy: { version: 'desc' },
    });
    const v = await this.db.audienceTemplateVersion.create({
      data: { templateId: t.id, version: (last?.version ?? 0) + 1, data: b, createdById: u.id },
    });
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'audience.version_created',
        targetType: 'audience_template',
        targetId: t.id,
        data: { version: v.version },
      }),
    );
    return { id: t.id, versionId: v.id, version: v.version, status: 'DRAFT (publique para activar)' };
  }

  @RequirePermissions('audience.manage')
  @HttpCode(200)
  @Post('audiences/:slug/publish')
  async publishAudience(
    @CurrentUser() u: AuthUser,
    @Param('slug') slug: string,
    @Body() b: { versionId?: string },
  ) {
    const t = await this.db.audienceTemplate.findUniqueOrThrow({
      where: { slug },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const vid = b?.versionId ?? t.versions[0]?.id;
    const v = await this.db.audienceTemplateVersion.findFirst({ where: { id: vid, templateId: t.id } });
    if (!v) throw new DomainError('NOT_FOUND', 'Versão não encontrada', 404);
    await this.db.audienceTemplateVersion.update({ where: { id: v.id }, data: { publishedAt: new Date() } });
    await this.db.audienceTemplate.update({
      where: { id: t.id },
      data: { status: 'PUBLISHED', currentVersionId: v.id },
    });
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'audience.published',
        targetType: 'audience_template',
        targetId: t.id,
        data: { version: v.version },
      }),
    );
    return { ok: true };
  }

  /**
   * Localização Angola para públicos existentes: cria e publica uma nova versão (geoMode COUNTRY) de cada público
   * publicado que ainda use PROVINCE/NEARBY. Não edita versões anteriores; campanhas já submetidas mantêm o payload
   * congelado — só as próximas submissões usam a nova versão.
   */
  @RequirePermissions('audience.manage')
  @HttpCode(200)
  @Post('audiences/apply-angola')
  async applyAngola(@CurrentUser() u: AuthUser, @Body(Z(audienceApplyAngolaSchema)) b: any) {
    const templates = await this.db.audienceTemplate.findMany({
      where: { status: 'PUBLISHED', ...(b.slugs?.length ? { slug: { in: b.slugs } } : {}) },
      orderBy: { slug: 'asc' },
    });
    const updated: { slug: string; version: number; previousGeoMode: string }[] = [];
    const skipped: string[] = [];
    for (const t of templates) {
      const cur = t.currentVersionId
        ? await this.db.audienceTemplateVersion.findUnique({ where: { id: t.currentVersionId } })
        : null;
      const data = (cur?.data ?? null) as Record<string, unknown> | null;
      if (!data || (data.geoMode ?? 'COUNTRY') === 'COUNTRY') {
        skipped.push(t.slug);
        continue;
      }
      await this.db.$transaction(async (tx) => {
        const last = await tx.audienceTemplateVersion.findFirst({
          where: { templateId: t.id },
          orderBy: { version: 'desc' },
        });
        const v = await tx.audienceTemplateVersion.create({
          data: {
            templateId: t.id,
            version: (last?.version ?? 0) + 1,
            data: { ...data, geoMode: 'COUNTRY', geoRadiusKm: null } as any,
            createdById: u.id,
            publishedAt: new Date(),
          },
        });
        await tx.audienceTemplate.update({ where: { id: t.id }, data: { currentVersionId: v.id } });
        await audit(tx, {
          actorType: 'ADMIN',
          actorUserId: u.id,
          action: 'audience.angola_applied',
          targetType: 'audience_template',
          targetId: t.id,
          data: {
            reason: b.reason,
            fromVersion: cur!.version,
            version: v.version,
            previousGeoMode: data.geoMode,
          },
        });
        updated.push({ slug: t.slug, version: v.version, previousGeoMode: String(data.geoMode) });
      });
    }
    return { ok: true, updated, skipped };
  }

  @RequirePermissions('audience.manage')
  @HttpCode(200)
  @Post('audiences/:slug/archive')
  async archiveAudience(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    await this.db.audienceTemplate.update({ where: { slug }, data: { status: 'ARCHIVED' } });
    await this.db.$transaction((tx) =>
      audit(tx, { actorType: 'ADMIN', actorUserId: u.id, action: 'audience.archived', data: { slug } }),
    );
    return { ok: true };
  }

  /** Pré-visualização técnica do payload gerado (sem expor ao cliente). */
  @RequirePermissions('audience.read')
  @HttpCode(200)
  @Post('audiences/:slug/preview')
  async previewAudience(
    @Param('slug') slug: string,
    @Body()
    b: { objective?: string; province?: string; latitude?: number; longitude?: number },
  ) {
    const t = await this.db.audienceTemplate.findUniqueOrThrow({ where: { slug } });
    const v = t.currentVersionId
      ? await this.db.audienceTemplateVersion.findUnique({ where: { id: t.currentVersionId } })
      : null;
    return buildAudiencePayload({
      template: (v?.data as any) ?? null,
      templateVersionId: v?.id ?? null,
      objective: (b?.objective as any) ?? (v?.data as any)?.recommendedObjective ?? 'MESSAGES',
      profile: {
        province: b?.province ?? 'Luanda',
        latitude: b?.latitude ?? null,
        longitude: b?.longitude ?? null,
      },
    });
  }

  // ───────── Negócios associados (categoria "Outro") ─────────
  @RequirePermissions('audience.read')
  @Get('business-associations')
  async businessAssociations(@Query('status') status?: string) {
    const rows = await this.db.businessAssociation.findMany({
      where: status ? { status: String(status).slice(0, 20) } : {},
      orderBy: [{ status: 'asc' }, { usageCount: 'desc' }],
      take: 200,
      include: { history: { orderBy: { createdAt: 'desc' }, take: 10 } },
    });
    const templates = await this.db.audienceTemplate.findMany({ select: { slug: true, name: true } });
    const name = (slug: string | null) =>
      slug ? (templates.find((t) => t.slug === slug)?.name ?? slug) : null;
    const profiles = await this.db.businessProfile.groupBy({
      by: ['businessAssociationId'],
      where: { businessAssociationId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      templateSlug: r.templateSlug,
      templateName: name(r.templateSlug),
      status: r.status,
      confidence: r.confidence,
      score: r.score,
      usageCount: r.usageCount,
      organizations: profiles.find((p) => p.businessAssociationId === r.id)?._count._all ?? 0,
      reviewedAt: r.reviewedAt,
      createdAt: r.createdAt,
      history: r.history.map((h) => ({
        event: h.event,
        fromSlug: h.fromSlug,
        toSlug: h.toSlug,
        actorType: h.actorType,
        reason: h.reason,
        createdAt: h.createdAt,
      })),
    }));
  }

  @RequirePermissions('audience.manage')
  @HttpCode(200)
  @Post('business-associations/:id/review')
  async reviewAssociation(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(Z(businessAssociationReviewSchema)) b: any,
  ) {
    const r = await this.db.$transaction((tx) => reviewBusinessAssociation(tx, { id, ...b, adminId: u.id }));
    return { ok: true, status: r.status, templateSlug: r.templateSlug };
  }

  // ───────── Desempenho dos Públicos ─────────
  @RequirePermissions('audience.read')
  @Get('audiences/performance')
  async audiencesPerformance(
    @Query(Z(audiencePerformanceQuerySchema)) f: any,
    @Query('includeTestData') includeTestData?: string,
  ) {
    const r = await audiencePerformance(this.db, { ...f, includeTestData: includeTestData === 'true' });
    return {
      ...r,
      note: 'Compare apenas públicos com o mesmo objectivo, plataforma e moeda. Conversões ainda não são recolhidas. Esta vista nunca altera a segmentação de campanhas activas ou aprovadas.',
    };
  }

  // ───────── Definições, interruptores, integrações ─────────
  @RequirePermissions('settings.read')
  @Get('settings')
  async settings() {
    return {
      environment: {
        appEnv: this.cfg.APP_ENV,
        nodeEnv: this.cfg.NODE_ENV,
        timezone: this.cfg.APP_TIMEZONE,
        currency: this.cfg.APP_CURRENCY,
      },
      flags: {
        AD_PUBLICATION_ENABLED: this.cfg.AD_PUBLICATION_ENABLED,
        META_PUBLICATION_ENABLED: this.cfg.META_PUBLICATION_ENABLED,
        REAL_PAYMENTS_ENABLED: this.cfg.REAL_PAYMENTS_ENABLED,
        EMAIL_DELIVERY_ENABLED: this.cfg.EMAIL_DELIVERY_ENABLED,
      },
      killSwitch: await getKillSwitch(this.db),
      integrations: integrationStatus(this.cfg),
      metaBusiness: metaBusinessConfig(this.cfg),
      webhookUrls: {
        appypay: `${this.cfg.APP_URL ?? '<APP_URL>'}/api/webhooks/appypay${this.cfg.APPYPAY_WEBHOOK_SECRET ? '?token=<APPYPAY_WEBHOOK_SECRET>' : ''}`,
        metaOAuthCallback:
          this.cfg.FB_REDIRECT_URI ?? `${this.cfg.APP_URL ?? '<APP_URL>'}/api/integrations/meta/callback`,
      },
    };
  }

  @RequirePermissions('settings.kill_switch')
  @HttpCode(200)
  @Post('settings/kill-switch')
  async killSwitch(@CurrentUser() u: AuthUser, @Body(Z(killSwitchSchema)) b: any) {
    const cur = await getKillSwitch(this.db);
    const next = { ...cur, [b.scope]: b.blockNewPublications };
    await this.db.platformSetting.upsert({
      where: { key: 'kill_switch' },
      update: { value: next, updatedById: u.id },
      create: { key: 'kill_switch', value: next, updatedById: u.id },
    });
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'settings.kill_switch',
        data: { scope: b.scope, block: b.blockNewPublications, reason: b.reason },
      }),
    );
    return next;
  }

  /** Separado do interruptor: pausa campanhas EXISTENTES, com confirmação explícita. */
  @RequirePermissions('settings.kill_switch')
  @HttpCode(200)
  @Post('settings/pause-all')
  async pauseAll(
    @CurrentUser() u: AuthUser,
    @Body(
      Z(
        z.object({
          provider: z.enum(['META', 'GOOGLE', 'TIKTOK', 'LINKEDIN']).optional(),
          confirm: z.literal('PAUSAR TODAS'),
          reason: z.string().trim().min(5).max(500),
        }),
      ),
    )
    b: any,
  ) {
    const r = await pauseAllRunning(
      { db: this.db, adapters: this.adapters },
      { provider: b.provider, adminId: u.id, reason: b.reason },
    );
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'ADMIN',
        actorUserId: u.id,
        action: 'settings.pause_all',
        data: { provider: b.provider, reason: b.reason, results: r },
      }),
    );
    return { results: r };
  }

  // ───────── Auditoria, jobs, notificações, suporte, planos ─────────
  @RequirePermissions('audit.read')
  @Get('audit')
  async auditLog(@Query('action') action?: string, @Query('organizationId') organizationId?: string) {
    return this.db.auditLog.findMany({
      where: {
        ...(action ? { action: { startsWith: String(action) } } : {}),
        ...(organizationId ? { organizationId: String(organizationId) } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
  }

  @RequirePermissions('admin.dashboard.read')
  @Get('jobs')
  async jobs() {
    const [publication, outbox] = await Promise.all([
      this.db.publicationJob.findMany({ orderBy: { updatedAt: 'desc' }, take: 100 }),
      this.db.outboxEvent.findMany({
        where: { status: { not: 'DISPATCHED' } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);
    return { publication, outbox };
  }

  @RequirePermissions('admin.dashboard.read')
  @Get('notifications')
  async notifications() {
    return this.db.notification.findMany({
      where: { audience: 'ADMIN' },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  @RequirePermissions('support.manage')
  @Get('support/tickets')
  async tickets() {
    return this.db.supportTicket.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  }

  @RequirePermissions('support.manage')
  @HttpCode(200)
  @Post('support/tickets/:id/status')
  async ticketStatus(
    @Param('id') id: string,
    @Body(Z(z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']) })))
    b: { status: string },
  ) {
    await this.db.supportTicket.update({ where: { id }, data: { status: b.status } });
    return { ok: true };
  }

  @RequirePermissions('settings.read')
  @Get('plans')
  async plans() {
    return (await this.db.plan.findMany()).map((p) => ({
      ...p,
      priceMinor: p.priceMinor === null ? null : n(p.priceMinor),
    }));
  }
}

function serializeSettlement(s: any) {
  const num = (v: bigint | null) => (v === null || v === undefined ? null : Number(v));
  return {
    ...s,
    platformSpendMinor: num(s.platformSpendMinor),
    reconciledSpendMinor: num(s.reconciledSpendMinor),
    mediaChargeMinor: num(s.mediaChargeMinor),
    feeChargeMinor: num(s.feeChargeMinor),
    taxChargeMinor: num(s.taxChargeMinor),
    refundMinor: num(s.refundMinor),
    overspendMinor: num(s.overspendMinor),
  };
}
