import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FX_CONFIG_SOURCE, resolveFxQuote, submitCampaign } from '@pm2/domain';
import { bootApp, makeAdmin, PNG_1080, registerAndLogin } from './api-helpers';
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

    // Privacidade: antes da validação administrativa, outra empresa NÃO vê a descrição escrita pelo cliente.
    const b = await registerAndLogin(app);
    const before = await b.c.get('/api/business-types?q=batatas');
    expect(before.status).toBe(200);
    expect(before.body.saved).toEqual([]);
    expect(JSON.stringify(before.body)).not.toContain('Venda de batatas');

    // Mesmo reutilizando a associação, a resposta devolve o texto da própria empresa, não o da outra.
    const r2 = await b.c.put('/api/business-profile', outro('venda de BATATAS'));
    expect(r2.body.association).toMatchObject({
      templateSlug: 'supermercado',
      reused: true,
      label: 'venda de BATATAS',
    });

    // Depois de o admin confirmar, o negócio passa a aparecer na pesquisa de outras empresas.
    const { c: admin } = await makeAdmin(app);
    const pending = await prisma.businessAssociation.findFirstOrThrow();
    const conf = await admin.post(`/api/admin/business-associations/${pending.id}/review`, {
      action: 'CONFIRM',
      reason: 'Descrição genérica, sem dados pessoais',
    });
    expect(conf.status).toBe(200);
    const c = await registerAndLogin(app);
    const search = await c.c.get('/api/business-types?q=batatas');
    expect(search.body.saved).toEqual([
      expect.objectContaining({ label: 'Venda de batatas', templateSlug: 'supermercado' }),
    ]);
    const assoc = await prisma.businessAssociation.findFirstOrThrow({ include: { history: true } });
    expect(assoc.usageCount).toBe(2);
    expect(assoc.history.map((h) => h.event).sort()).toEqual(['CONFIRMED', 'CREATED', 'REUSED']);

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

describe('públicos existentes recebem localização Angola por nova versão', () => {
  it('apply-angola publica nova versão COUNTRY sem alterar campanhas já submetidas', async () => {
    const { c: admin } = await makeAdmin(app);
    // Público publicado ainda com localização provincial (estado anterior à reunião).
    const rest = (await admin.get('/api/admin/audiences')).body.find((t: any) => t.slug === 'restaurante');
    const prov = await admin.post('/api/admin/audiences', { ...rest.data, geoMode: 'PROVINCE' });
    expect(
      (await admin.post('/api/admin/audiences/restaurante/publish', { versionId: prov.body.versionId }))
        .status,
    ).toBe(200);

    const ctx = await makeOrg({ balanceKz: 50000 });
    const submit = async (key: string) => {
      const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id);
      const r = await submitCampaign(
        prisma,
        {
          organizationId: ctx.org.id,
          campaignId: c.id,
          userId: ctx.user.id,
          expectedTotalMinor: TOTAL_7D,
          idempotencyKey: key + c.id,
        },
        noIntent,
      );
      return prisma.campaignVersion.findUniqueOrThrow({ where: { id: r.versionId } });
    };
    const old = await submit('ang-old-');
    expect((old.audiencePayload as any).geo.mode).toBe('PROVINCE');

    // Exige confirmação explícita e justificação.
    expect((await admin.post('/api/admin/audiences/apply-angola', { reason: 'Reunião' })).status).toBe(400);
    const r = await admin.post('/api/admin/audiences/apply-angola', {
      confirm: true,
      reason: 'Reunião: Angola por defeito',
    });
    expect(r.status).toBe(200);
    expect(r.body.updated).toEqual([
      expect.objectContaining({ slug: 'restaurante', previousGeoMode: 'PROVINCE' }),
    ]);
    expect(r.body.skipped.length).toBeGreaterThan(0);
    expect(await prisma.auditLog.count({ where: { action: 'audience.angola_applied' } })).toBe(1);

    // A versão PROVINCE mantém-se intacta (histórico) e a campanha anterior não muda.
    const provRow = await prisma.audienceTemplateVersion.findUniqueOrThrow({
      where: { id: prov.body.versionId },
    });
    expect((provRow.data as any).geoMode).toBe('PROVINCE');
    const oldAfter = await prisma.campaignVersion.findUniqueOrThrow({ where: { id: old.id } });
    expect(oldAfter.audiencePayload).toEqual(old.audiencePayload);
    expect(oldAfter.audienceTemplateVersionId).toBe(old.audienceTemplateVersionId);

    // A próxima submissão usa a nova versão (Angola, todo o país).
    const next = await submit('ang-new-');
    expect((next.audiencePayload as any).geo).toEqual({ mode: 'COUNTRY', country: 'AO' });
    expect(next.audienceTemplateVersionId).not.toBe(old.audienceTemplateVersionId);

    // Idempotente: nada mais para actualizar.
    const again = await admin.post('/api/admin/audiences/apply-angola', {
      confirm: true,
      reason: 'Repetição',
    });
    expect(again.body.updated).toEqual([]);
  });
});

describe('várias empresas por utilizador: dados e contas isolados', () => {
  it('o mesmo utilizador gere duas empresas independentes sem mistura de perfil, contas, tutorial ou campanhas', async () => {
    const u = await registerAndLogin(app);
    const org1 = u.orgId;
    const created = await u.c.post('/api/organizations', { name: 'Segunda Empresa Lda' });
    expect(created.status).toBeLessThan(300);
    const org2 = created.body.id as string;
    expect(org2).toBeTruthy();
    expect(org2).not.toBe(org1);
    const orgs = await u.c.get('/api/organizations');
    expect(orgs.body.map((o: any) => o.id).sort()).toEqual([org1, org2].sort());

    // Empresa 1: perfil, ligação Meta, tutorial e campanha.
    u.c.orgId = org1;
    await u.c.put('/api/business-profile', outro('Venda de batatas'));
    expect((await u.c.post('/api/integrations/meta/connect')).status).toBe(200);
    await u.c.put('/api/onboarding', { dismissed: true });
    const page1 = (await u.c.get('/api/campaigns/options')).body.assets.find(
      (x: any) => x.type === 'FB_PAGE',
    );
    const camp1 = await u.c.post('/api/campaigns', { name: 'Campanha E1', pageAssetId: page1.id });
    expect(camp1.status).toBeLessThan(300);

    // Carteira (pagamento FAKE), criativo e convite de utilizador na empresa 1.
    const top = await u.c.post('/api/wallet/topup', {
      amountMinor: 10_000_00,
      method: 'REF',
      idempotencyKey: 'multi-org-topup-1',
    });
    expect(top.status).toBeLessThan(300);
    const cr1 = await u.c.upload('/api/creatives', PNG_1080, 'empresa1.png');
    expect(cr1.status).toBeLessThan(300);
    expect(
      (await u.c.post('/api/memberships/invite', { email: `colega.${Date.now()}@teste.ao`, role: 'ADMIN' }))
        .status,
    ).toBeLessThan(300);
    await prisma.metricsDaily.create({
      data: {
        organizationId: org1,
        campaignId: camp1.body.id,
        provider: 'META',
        currency: 'USD',
        externalObjectId: 'multi-org-ad',
        date: new Date('2026-11-20'),
        spendMinor: 500n,
        impressions: 1000n,
      },
    });
    const rep1 = await u.c.get('/api/reports/summary');
    expect(JSON.stringify(rep1.body)).toContain('META');

    // Empresa 2: começa vazia e independente.
    u.c.orgId = org2;
    const w2 = await u.c.get('/api/wallet');
    expect(w2.body).toMatchObject({ availableMinor: 0, reservedMinor: 0, pendingMinor: 0 });
    const pay2 = (await u.c.get('/api/payments')).body;
    expect(pay2.items ?? pay2).toEqual([]);
    const cr2 = await u.c.get('/api/creatives');
    expect((cr2.body.items ?? cr2.body).map((x: any) => x.id)).not.toContain(cr1.body.id);
    const mem2 = await u.c.get('/api/memberships');
    expect(JSON.stringify(mem2.body)).not.toContain('colega.');
    const rep2 = await u.c.get('/api/reports/summary');
    expect(JSON.stringify(rep2.body)).not.toContain('META');
    expect(
      JSON.stringify((await u.c.get(`/api/reports/summary?campaignId=${camp1.body.id}`)).body),
    ).not.toContain('META');
    const p2 = await u.c.get('/api/business-profile');
    expect(p2.body.organization.id).toBe(org2);
    expect(p2.body.profile).toBeNull();
    const opts2 = await u.c.get('/api/campaigns/options');
    expect(opts2.body.assets).toEqual([]);
    expect((await u.c.get(`/api/integrations/meta/posts?pageAssetId=${page1.id}`)).body).toMatchObject({
      available: false,
      items: [],
    });
    expect((await u.c.get('/api/onboarding')).body.autoStart).toBe(true);
    expect((await u.c.get(`/api/campaigns/${camp1.body.id}`)).status).toBe(404);
    expect((await u.c.get('/api/campaigns')).body.items ?? []).toEqual([]);
    // Não pode usar a Página da empresa 1 numa campanha da empresa 2.
    const cross = await u.c.post('/api/campaigns', { name: 'Cruzada', pageAssetId: page1.id });
    expect(cross.status).toBe(422);
    expect(cross.body.code).toBe('PAGE_NOT_AUTHORIZED');
    const own = await u.c.post('/api/campaigns', { name: 'Própria' });
    expect((await u.c.patch(`/api/campaigns/${own.body.id}`, { pageAssetId: page1.id })).status).toBe(422);

    // Ligação própria na empresa 2 (a autorização activa da empresa 1 não bloqueia nem é reutilizada).
    await u.c.put('/api/business-profile', { ...outro('Loja de roupa'), tradeName: 'Segunda Empresa' });
    expect((await u.c.post('/api/integrations/meta/connect')).status).toBe(200);
    const page2 = (await u.c.get('/api/campaigns/options')).body.assets.find(
      (x: any) => x.type === 'FB_PAGE',
    );
    expect(page2.id).not.toBe(page1.id);
    expect(await prisma.connectedAccount.count({ where: { organizationId: org1 } })).toBe(1);
    expect(await prisma.connectedAccount.count({ where: { organizationId: org2 } })).toBe(1);

    // Desligar na empresa 2 não afecta a empresa 1.
    await u.c.post('/api/integrations/meta/disconnect');
    u.c.orgId = org1;
    const back = await u.c.get('/api/campaigns/options');
    expect(back.body.assets.map((a: any) => a.id)).toContain(page1.id);
    const p1 = await u.c.get('/api/business-profile');
    expect(p1.body.profile).toMatchObject({
      tradeName: 'Negócio Novo',
      businessTypeOther: 'Venda de batatas',
    });
    expect((await u.c.get(`/api/campaigns/${camp1.body.id}`)).status).toBe(200);
    expect((await u.c.get('/api/onboarding')).body.autoStart).toBe(false);

    // Uma empresa a que o utilizador não pertence continua inacessível.
    const stranger = await registerAndLogin(app);
    u.c.orgId = stranger.orgId;
    expect((await u.c.get('/api/business-profile')).status).toBe(403);
  });
});
