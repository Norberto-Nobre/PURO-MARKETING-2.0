import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import Redis from 'ioredis';
import { AppConfig } from '@pm2/config';
import { n } from '@pm2/database';
import { DomainError, PrismaFakeChargeStore } from '@pm2/domain';
import { FakePaymentProvider, PaymentProvider } from '@pm2/integrations';
import {
  AuthUser,
  CurrentOrg,
  CurrentUser,
  OrgContext,
  Public,
  RequireOrg,
  SkipCsrf,
} from '../../common/context';
import { MailerService } from '../../common/mailer.service';
import { PrismaService } from '../../common/prisma.service';
import { APP_CONFIG, PAYMENT_PROVIDER } from '../../common/tokens';
import { Z } from '../../common/zod.pipe';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(
    private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { status: 'ok', service: 'pm2-api', time: new Date().toISOString() };
  }

  /** Readiness: MySQL e Redis acessíveis e migrations aplicadas. Sem detalhes sensíveis. */
  @Public()
  @Get('ready')
  async ready(@Res() res: Response) {
    const checks: Record<string, boolean> = {};
    try {
      await this.db.$queryRaw`SELECT 1`;
      const pending = await this.db.$queryRaw<
        { n: bigint }[]
      >`SELECT COUNT(*) AS n FROM _prisma_migrations WHERE finished_at IS NULL`;
      checks.mysql = Number(pending[0].n) === 0;
    } catch {
      checks.mysql = false;
    }
    if (this.cfg.REDIS_URL) {
      const r = new Redis(this.cfg.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        connectTimeout: 2000,
      });
      try {
        await r.connect();
        checks.redis = (await r.ping()) === 'PONG';
      } catch {
        checks.redis = false;
      } finally {
        r.disconnect();
      }
    }
    const ok = Object.values(checks).every(Boolean);
    return res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'not_ready', checks });
  }
}

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly db: PrismaService) {}

  @RequireOrg()
  @Get()
  async list(@CurrentOrg() org: OrgContext) {
    const rows = await this.db.notification.findMany({
      where: { organizationId: org.id, audience: 'CLIENT' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return {
      unread: rows.filter((r) => !r.readAt).length,
      items: rows.map((r) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        body: r.body,
        link: r.link,
        readAt: r.readAt,
        createdAt: r.createdAt,
      })),
    };
  }

  @RequireOrg()
  @HttpCode(200)
  @Post('read-all')
  async readAll(@CurrentOrg() org: OrgContext) {
    await this.db.notification.updateMany({
      where: { organizationId: org.id, audience: 'CLIENT', readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }
}

@ApiTags('reports')
@RequireOrg()
@Controller('reports')
export class ReportsController {
  constructor(private readonly db: PrismaService) {}

  private async rows(orgId: string, from?: string, to?: string, campaignId?: string, provider?: string) {
    const where: any = { organizationId: orgId };
    if (from || to)
      where.date = {
        ...(from ? { gte: new Date(from + 'T00:00:00Z') } : {}),
        ...(to ? { lte: new Date(to + 'T00:00:00Z') } : {}),
      };
    if (campaignId) where.campaignId = campaignId;
    if (provider) where.provider = provider;
    return this.db.metricsDaily.findMany({ where, orderBy: { date: 'asc' }, take: 5000 });
  }

  @Get('summary')
  async summary(
    @CurrentOrg() org: OrgContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('campaignId') campaignId?: string,
    @Query('provider') provider?: string,
  ) {
    const rows = await this.rows(org.id, from, to, campaignId, provider);
    const byProvider: Record<string, any> = {};
    for (const r of rows) {
      const k = `${r.provider}:${r.currency}`;
      byProvider[k] ??= {
        provider: r.provider,
        currency: r.currency,
        spendMinor: 0,
        impressions: 0,
        clicks: 0,
        leads: 0,
        conversations: 0,
        reachDailySum: 0,
      };
      const b = byProvider[k];
      b.spendMinor += n(r.spendMinor);
      b.impressions += n(r.impressions);
      b.clicks += n(r.clicks);
      b.leads += r.leads;
      b.conversations += r.conversations;
      b.reachDailySum += n(r.reach);
    }
    const providers = Object.values(byProvider).map((b: any) => ({
      ...b,
      cpcMinor: b.clicks ? Math.round(b.spendMinor / b.clicks) : null,
      cpmMinor: b.impressions ? Math.round((b.spendMinor * 1000) / b.impressions) : null,
      ctr: b.impressions ? b.clicks / b.impressions : null,
      costPerLeadMinor: b.leads ? Math.round(b.spendMinor / b.leads) : null,
      costPerConversationMinor: b.conversations ? Math.round(b.spendMinor / b.conversations) : null,
    }));
    const daily = Object.values(
      rows.reduce((acc: any, r) => {
        const d = r.date.toISOString().slice(0, 10);
        acc[d] ??= { date: d, spendMinor: 0, impressions: 0, clicks: 0, conversations: 0, leads: 0 };
        acc[d].spendMinor += n(r.spendMinor);
        acc[d].impressions += n(r.impressions);
        acc[d].clicks += n(r.clicks);
        acc[d].conversations += r.conversations;
        acc[d].leads += r.leads;
        return acc;
      }, {}),
    );
    const last = rows.reduce<Date | null>((m, r) => (!m || r.fetchedAt > m ? r.fetchedAt : m), null);
    return {
      providers,
      daily,
      lastSyncAt: last,
      mock: rows.some((r) => r.isMock),
      roas: null,
      notes: [
        'Alcance não é somado entre plataformas nem entre dias como pessoas únicas.',
        'ROAS indisponível: não existem receitas/conversões mensuráveis configuradas.',
        'As plataformas podem actualizar métricas com atraso de até 72 h.',
      ],
    };
  }

  @Get('export.csv')
  async csv(
    @CurrentOrg() org: OrgContext,
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('campaignId') campaignId?: string,
  ) {
    const rows = await this.rows(org.id, from, to, campaignId);
    const camps = await this.db.campaign.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.campaignId))] } },
      select: { id: true, name: true },
    });
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // protecção contra CSV injection
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
      [
        'data',
        'campanha',
        'plataforma',
        'moeda',
        'gasto',
        'impressoes',
        'alcance_diario',
        'cliques',
        'leads',
        'conversas',
        'modo',
      ].join(','),
    ];
    for (const r of rows) {
      lines.push(
        [
          r.date.toISOString().slice(0, 10),
          camps.find((c) => c.id === r.campaignId)?.name,
          r.provider,
          r.currency,
          (n(r.spendMinor) / 100).toFixed(2),
          n(r.impressions),
          n(r.reach),
          n(r.clicks),
          r.leads,
          r.conversations,
          r.isMock ? 'MOCK' : 'REAL',
        ]
          .map(esc)
          .join(','),
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pm2-relatorio.csv"');
    res.end('﻿' + lines.join('\n'));
  }
}

@ApiTags('leads-support')
@RequireOrg()
@Controller()
export class LeadsSupportController {
  constructor(private readonly db: PrismaService) {}

  @Get('leads')
  async leads(@CurrentOrg() org: OrgContext) {
    const count = await this.db.lead.count({ where: { organizationId: org.id } });
    return {
      items: [],
      total: count,
      available: false,
      reason:
        'A recolha de leads exige a permissão leads_retrieval aprovada pela Meta e formulários instantâneos. Ainda não activo.',
    };
  }

  @Get('support/tickets')
  async tickets(@CurrentOrg() org: OrgContext) {
    return this.db.supportTicket.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  @Post('support/tickets')
  async create(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Body(
      Z(z.object({ subject: z.string().trim().min(3).max(200), body: z.string().trim().min(5).max(5000) })),
    )
    b: { subject: string; body: string },
  ) {
    const t = await this.db.supportTicket.create({
      data: { organizationId: org.id, createdById: u.id, subject: b.subject, body: b.body },
    });
    await this.db.notification.create({
      data: {
        audience: 'ADMIN',
        type: 'admin.support.ticket',
        title: 'Novo pedido de suporte',
        body: b.subject,
        link: '/admin/suporte',
      },
    });
    return { id: t.id };
  }
}

/** Utilitários de desenvolvimento/teste. Recusados fora de development/test/demo e sem provedor fake. */
@ApiTags('dev')
@Public()
@SkipCsrf()
@Controller('dev')
export class DevController {
  constructor(
    private readonly db: PrismaService,
    private readonly mailer: MailerService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  private guard() {
    if (!this.cfg.isTestLike || this.cfg.isProduction)
      throw new DomainError('NOT_FOUND', 'Não encontrado', 404);
  }

  @Get('outbox')
  outbox(@Query('to') to?: string) {
    this.guard();
    return this.mailer.outbox.filter((m) => !to || m.to === to).slice(-20);
  }

  @HttpCode(200)
  @Post('fake-payments/:intentId/:status')
  async simulate(@Param('intentId') intentId: string, @Param('status') status: string) {
    this.guard();
    if (!(this.payments instanceof FakePaymentProvider))
      throw new DomainError('NOT_FAKE', 'Provedor fake inactivo', 409);
    if (!['SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELLED'].includes(status))
      throw new DomainError('VALIDATION', 'Estado inválido', 422);
    const i = await this.db.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
    await this.payments.simulate(i.providerChargeId!, status as any);
    return { ok: true, note: 'Simulação FAKE — envie agora o webhook ou aguarde o polling.' };
  }
}

export { PrismaFakeChargeStore };
