import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FX_CONFIG_SOURCE, resolveFxQuote, submitCampaign } from '@pm2/domain';
import { bootApp, makeAdmin, registerAndLogin } from './api-helpers';
import { draftCampaign, makeOrg, prisma, resetDb, TOTAL_7D } from './helpers';

let app: INestApplication;
beforeAll(async () => {
  await resetDb();
  app = await bootApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const outro = (text: string) => ({
  tradeName: 'Negócio Novo',
  businessTypeSlug: 'outro',
  businessTypeOther: text,
  province: 'Luanda',
  whatsappNumber: '923 000 000',
  language: 'pt-AO',
});

const noIntent = async () => {
  throw new Error('não devia criar cobrança');
};

describe('negócios não registados: associação automática, guardar e reutilizar', () => {
  it('"Venda de batatas" é associado ao público mais próximo, guardado e reutilizado por outra empresa', async () => {
    const a = await registerAndLogin(app);
    const r1 = await a.c.put('/api/business-profile', outro('Venda de batatas'));
    expect(r1.status).toBe(200);
    expect(r1.body.association).toMatchObject({
      templateSlug: 'supermercado',
      status: 'AUTO_ASSOCIATED',
      reused: false,
    });
    expect(r1.body.needsReview).toBe(false);

    // Guardar o perfil de novo com o mesmo texto não cria nova associação nem duplica utilizações.
    await a.c.put('/api/business-profile', outro('Venda de batatas'));
    expect(await prisma.businessAssociation.count()).toBe(1);

    // Outra empresa encontra o negócio na pesquisa e reutiliza-o.
    const b = await registerAndLogin(app);
    const search = await b.c.get('/api/business-types?q=batatas');
    expect(search.body.saved).toEqual([
      expect.objectContaining({ label: 'Venda de batatas', templateSlug: 'supermercado' }),
    ]);
    const r2 = await b.c.put('/api/business-profile', outro('venda de BATATAS'));
    expect(r2.body.association).toMatchObject({ templateSlug: 'supermercado', reused: true });
    const assoc = await prisma.businessAssociation.findFirstOrThrow({ include: { history: true } });
    expect(assoc.usageCount).toBe(2);
    expect(assoc.history.map((h) => h.event).sort()).toEqual(['CREATED', 'REUSED']);

    // A próxima campanha usa o público associado (versão do modelo congelada).
    const opts = await b.c.get('/api/campaigns/options');
    expect(opts.body.businessType).toMatchObject({ slug: 'outro', name: 'venda de BATATAS' });
    expect(opts.body.audience.location).toBe('Angola (todo o país)');
  });

  it('associação incerta exige revisão humana; o admin reatribui com histórico imutável e auditoria', async () => {
    const a = await registerAndLogin(app);
    const r = await a.c.put('/api/business-profile', outro('Serviços de zxqv'));
    expect(r.body.needsReview).toBe(true);
    const assoc = await prisma.businessAssociation.findFirstOrThrow({
      where: { normalized: 'servicos de zxqv' },
    });
    expect(assoc.status).toBe('PENDING_REVIEW');
    expect(assoc.templateSlug).toBeNull();

    const { c: admin } = await makeAdmin(app);
    const list = await admin.get('/api/admin/business-associations?status=PENDING_REVIEW');
    expect(list.body.map((x: any) => x.id)).toContain(assoc.id);
    // Reatribuir exige público publicado e justificação.
    expect(
      (
        await admin.post(`/api/admin/business-associations/${assoc.id}/review`, {
          action: 'REASSIGN',
          reason: 'ok',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.post(`/api/admin/business-associations/${assoc.id}/review`, {
          action: 'REASSIGN',
          templateSlug: 'inexistente',
          reason: 'Teste',
        })
      ).status,
    ).toBe(422);
    const ok = await admin.post(`/api/admin/business-associations/${assoc.id}/review`, {
      action: 'REASSIGN',
      templateSlug: 'servicos-domesticos',
      reason: 'Serviços ao domicílio',
    });
    expect(ok.status).toBe(200);
    const profile = await prisma.businessProfile.findUniqueOrThrow({ where: { organizationId: a.orgId } });
    expect(profile).toMatchObject({ suggestedTypeSlug: 'servicos-domesticos', needsReview: false });
    expect(await prisma.auditLog.count({ where: { action: 'business_association.reassign' } })).toBe(1);
    const ev = await prisma.businessAssociationEvent.findFirstOrThrow({
      where: { associationId: assoc.id, event: 'REASSIGNED' },
    });
    await expect(
      prisma.$executeRaw`UPDATE business_association_events SET reason = 'x' WHERE id = ${ev.id}`,
    ).rejects.toThrow(/imutável/);
    await expect(
      prisma.$executeRaw`DELETE FROM business_association_events WHERE id = ${ev.id}`,
    ).rejects.toThrow(/imutável/);
  });

  it('cliente não pode rever associações (permissão audience.manage)', async () => {
    const a = await registerAndLogin(app);
    const assoc = await prisma.businessAssociation.findFirstOrThrow();
    const r = await a.c.post(`/api/admin/business-associations/${assoc.id}/review`, {
      action: 'REJECT',
      reason: 'tentativa',
    });
    expect([401, 403]).toContain(r.status);
  });
});

describe('segmentação automática e congelada na submissão', () => {
  it('segmentação manual enviada pelo cliente é ignorada; público = Angola; versão submetida não muda após revisão', async () => {
    const ctx = await makeOrg({ balanceKz: 20000 });
    const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id, {
      geoMode: 'NEARBY',
      geoProvince: 'Huíla',
      placements: ['INSTAGRAM'],
    } as any);
    const draft = (await prisma.campaignVersion.findFirstOrThrow({ where: { campaignId: c.id } }))
      .data as any;
    expect(draft.geoMode).toBeUndefined();
    expect(draft.placements).toBeUndefined();
    const r = await submitCampaign(
      prisma,
      {
        organizationId: ctx.org.id,
        campaignId: c.id,
        userId: ctx.user.id,
        expectedTotalMinor: TOTAL_7D,
        idempotencyKey: 'sub-' + c.id,
      },
      noIntent,
    );
    const v = await prisma.campaignVersion.findUniqueOrThrow({ where: { id: r.versionId } });
    const a = v.audiencePayload as any;
    expect(a.geo).toEqual({ mode: 'COUNTRY', country: 'AO' });
    expect(a.engineVersion).toBe(2);
    expect(a.templateSlug).toBe('restaurante');
    expect(v.audienceTemplateVersionId).toBe(a.templateVersionId);

    // Nova versão do modelo pelo admin: a campanha já submetida mantém o público congelado.
    const { c: admin } = await makeAdmin(app);
    const tpl = await admin.get('/api/admin/audiences');
    const rest = tpl.body.find((t: any) => t.slug === 'restaurante');
    const up = await admin.post('/api/admin/audiences', { ...rest.data, geoMode: 'PROVINCE' });
    expect(up.status).toBeLessThan(300);
    const after = await prisma.campaignVersion.findUniqueOrThrow({ where: { id: r.versionId } });
    expect(after.audiencePayload).toEqual(v.audiencePayload);
  });
});

describe('ecrã preparatório: plataforma, identidade e publicações existentes', () => {
  it('opções expõem Páginas autorizadas (com id) e o público automático; publicações DEMO no modo mock', async () => {
    const a = await registerAndLogin(app);
    await a.c.put('/api/business-profile', outro('Venda de batatas'));
    let opts = await a.c.get('/api/campaigns/options');
    expect(opts.body.assets).toEqual([]);
    expect((await a.c.get('/api/integrations/meta/posts')).body).toMatchObject({
      available: false,
      items: [],
    });
    await a.c.post('/api/integrations/meta/connect');
    opts = await a.c.get('/api/campaigns/options');
    const page = opts.body.assets.find((x: any) => x.type === 'FB_PAGE');
    expect(page.id).toBeTruthy();
    expect(opts.body.audience.placements).toBe('Facebook e Instagram');
    const posts = await a.c.get(`/api/integrations/meta/posts?pageAssetId=${page.id}`);
    expect(posts.body.available).toBe(true);
    expect(posts.body.items.some((p: any) => !p.eligible)).toBe(true);

    // Isolamento: outra organização não lê as publicações desta Página.
    const b = await registerAndLogin(app);
    const other = await b.c.get(`/api/integrations/meta/posts?pageAssetId=${page.id}`);
    expect(other.body).toMatchObject({ available: false, items: [] });

    // A Página escolhida fica no rascunho.
    const camp = await a.c.post('/api/campaigns', { name: 'Teste', pageAssetId: page.id });
    const d = await a.c.get(`/api/campaigns/${camp.body.id}`);
    expect(d.body.draft.pageAssetId).toBe(page.id);
  });

  it('uma autorização activa por plataforma: não liga outra conta sem desligar a actual (sem apagar nada)', async () => {
    const a = await registerAndLogin(app);
    await prisma.connectedAccount.create({
      data: {
        organizationId: a.orgId,
        provider: 'META',
        externalUserId: 'fb-user-real',
        displayName: 'Conta existente',
        connectedById: a.userId,
      },
    });
    const r = await a.c.post('/api/integrations/meta/connect');
    expect(r.status).toBe(409);
    expect(await prisma.connectedAccount.count({ where: { organizationId: a.orgId } })).toBe(1);
    await a.c.post('/api/integrations/meta/disconnect');
    expect((await a.c.post('/api/integrations/meta/connect')).status).toBe(200);
    expect(await prisma.connectedAccount.count({ where: { organizationId: a.orgId } })).toBe(2);
  });
});

describe('tutorial interactivo: progresso guardado e isolado', () => {
  it('auto-início, progresso, saltar, recomeçar e lista de configuração real', async () => {
    const a = await registerAndLogin(app);
    let s = await a.c.get('/api/onboarding');
    expect(s.body.autoStart).toBe(true);
    expect(s.body.checklist.find((x: any) => x.key === 'profile').done).toBe(true); // e-mail verificado
    expect(s.body.checklist.find((x: any) => x.key === 'business').done).toBe(false);
    s = await a.c.put('/api/onboarding', { currentStep: 'social', completedSteps: ['profile', 'business'] });
    expect(s.body.tutorial).toMatchObject({ currentStep: 'social', completedSteps: ['profile', 'business'] });
    expect((await a.c.put('/api/onboarding', { currentStep: 'inventado' })).status).toBe(400);
    s = await a.c.put('/api/onboarding', { dismissed: true });
    expect(s.body.autoStart).toBe(false);
    await a.c.put('/api/business-profile', outro('Venda de batatas'));
    s = await a.c.get('/api/onboarding');
    expect(s.body.checklist.find((x: any) => x.key === 'business').done).toBe(true);
    s = await a.c.post('/api/onboarding/restart');
    expect(s.body.tutorial).toMatchObject({ currentStep: 'profile', completedSteps: [], restartCount: 1 });
    expect(s.body.autoStart).toBe(true);

    // Outro utilizador/organização tem o seu próprio progresso.
    const b = await registerAndLogin(app);
    const sb = await b.c.get('/api/onboarding');
    expect(sb.body.tutorial.completedSteps).toEqual([]);
    expect(sb.body.tutorial.restartCount).toBe(0);
  });
});

describe('desempenho dos públicos (admin)', () => {
  it('agrega métricas reais por público/versão/objectivo; dados de teste excluídos por defeito', async () => {
    const ctx = await makeOrg({ balanceKz: 20000 });
    const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id);
    await submitCampaign(
      prisma,
      {
        organizationId: ctx.org.id,
        campaignId: c.id,
        userId: ctx.user.id,
        expectedTotalMinor: TOTAL_7D,
        idempotencyKey: 'perf-' + c.id,
      },
      noIntent,
    );
    const base = { organizationId: ctx.org.id, campaignId: c.id, provider: 'META', currency: 'USD' };
    await prisma.metricsDaily.createMany({
      data: [
        {
          ...base,
          externalObjectId: 'ad1',
          date: new Date('2026-11-02'),
          spendMinor: 1000n,
          impressions: 5000n,
          clicks: 50n,
          conversations: 10,
        },
        {
          ...base,
          externalObjectId: 'ad1',
          date: new Date('2026-11-10'),
          spendMinor: 1000n,
          impressions: 5000n,
          clicks: 30n,
          conversations: 10,
        },
        {
          ...base,
          externalObjectId: 'ad2',
          date: new Date('2026-11-10'),
          spendMinor: 99999n,
          conversations: 1,
          isMock: true,
        },
      ],
    });
    const { c: admin } = await makeAdmin(app);
    const r = await admin.get('/api/admin/audiences/performance?objective=MESSAGES');
    expect(r.status).toBe(200);
    expect(r.body.excludedTestRows).toBe(1);
    const row = r.body.rows.find((x: any) => x.templateSlug === 'restaurante');
    expect(row).toMatchObject({
      objective: 'MESSAGES',
      provider: 'META',
      currency: 'USD',
      campaigns: 1,
      modelVersion: 1,
      spendMinor: 2000,
      conversations: 20,
      resultMetric: 'conversations',
      results: 20,
      costPerResultMinor: 100,
      conversions: null,
      isTestData: false,
      investedAoaMinor: 948500,
    });
    expect(row.timeline.map((w: any) => w.week)).toEqual(['2026-11-02', '2026-11-09']);
    const withTest = await admin.get('/api/admin/audiences/performance?includeTestData=true');
    expect(withTest.body.rows.some((x: any) => x.isTestData)).toBe(true);
    expect((await admin.get('/api/admin/audiences/performance?from=2026-13-01')).status).toBe(400);

    // Só leitura: o público congelado da campanha não muda.
    const cv = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(cv.status).toBe('AGUARDANDO_APROVACAO');

    // Cliente sem acesso.
    const cli = await registerAndLogin(app);
    expect([401, 403]).toContain((await cli.c.get('/api/admin/audiences/performance')).status);
  });
});

describe('META_EXCHANGE_RATE_AOA_PER_USD: recurso controlado com cotação versionada', () => {
  it('cria cotação auditada só sem cotação válida; reutiliza-a; não toca noutras moedas', async () => {
    const future = new Date('2031-01-01T10:00:00Z');
    const before = await prisma.fxQuote.count();
    expect(await resolveFxQuote(prisma, 'USD', future)).toBeNull();
    const q = await resolveFxQuote(prisma, 'USD', future, '950.25');
    expect(q).toMatchObject({ rateScaled: 950_250_000n, source: FX_CONFIG_SOURCE });
    expect(await prisma.fxQuote.count()).toBe(before + 1);
    const again = await resolveFxQuote(prisma, 'USD', new Date(future.getTime() + 3600_000), '999');
    expect(again!.id).toBe(q!.id); // cotação válida prevalece sobre a configuração
    expect(await resolveFxQuote(prisma, 'EUR', future, '950')).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'fx.quote_from_config' } })).toBe(1);
  });
});
