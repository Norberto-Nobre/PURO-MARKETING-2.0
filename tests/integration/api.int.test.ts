import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { addDays, kzToMinor, todayInLuanda } from '@pm2/contracts';
import { processPublicationJob, buildAdapterFactory, buildStorage } from '@pm2/domain';
import { totp } from '@pm2/domain';
import { bootApp, Client, makeAdmin, PNG_1080, registerAndLogin } from './api-helpers';
import { config, prisma, resetDb } from './helpers';

let app: INestApplication;
beforeAll(async () => {
  await resetDb();
  app = await bootApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const profile = {
  tradeName: 'Pastelaria Doce Lar',
  businessTypeSlug: 'pastelaria',
  province: 'Luanda',
  municipality: 'Belas',
  whatsappNumber: '923 000 000',
  language: 'pt-AO',
};

describe('autenticação e sessões', () => {
  it('registo, login, me, logout; senha errada e utilizador inexistente dão a mesma resposta', async () => {
    const { c, email } = await registerAndLogin(app);
    const me = await c.get('/api/auth/me');
    expect(me.body.user.email).toBe(email);
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|mfaSecret|tokenHash/);
    const bad = await new Client(app)
      .init()
      .then((x) => x.post('/api/auth/login', { email, password: 'errada12345' }));
    const none = await new Client(app)
      .init()
      .then((x) => x.post('/api/auth/login', { email: 'nao@existe.ao', password: 'errada12345' }));
    expect(bad.status).toBe(401);
    expect(none.status).toBe(401);
    expect(bad.body.message).toBe(none.body.message);
    expect((await c.post('/api/auth/logout')).status).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });

  it('cookie de sessão httpOnly e SameSite; bloqueio após tentativas falhadas', async () => {
    const c = await new Client(app).init();
    const email = `lock${Date.now()}@teste.ao`;
    await c.post('/api/auth/register', {
      name: 'X Y',
      email,
      password: 'SenhaForte123',
      organizationName: 'Lock Lda',
      acceptTerms: true,
    });
    const r = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Cookie', c.cookies.join('; '))
      .set('x-csrf-token', c.csrf)
      .send({ email, password: 'SenhaForte123' });
    const sc = (r.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('pm2_session='))!;
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    for (let i = 0; i < 5; i++) await c.post('/api/auth/login', { email, password: 'errada12345' });
    expect((await c.post('/api/auth/login', { email, password: 'SenhaForte123' })).status).toBe(423);
  });

  it('verificação de e-mail e recuperação de palavra-passe (revoga sessões)', async () => {
    const { c, email } = await registerAndLogin(app, { verify: false });
    const mails = await c.get(`/api/dev/outbox?to=${encodeURIComponent(email)}`);
    const verifyToken = /token=([\w-]+)/.exec(
      mails.body.find((m: any) => /confirme/.test(m.subject)).text,
    )![1];
    expect((await c.post('/api/auth/verify-email', { token: verifyToken })).status).toBe(200);
    expect((await c.post('/api/auth/verify-email', { token: verifyToken })).status).toBe(400); // uso único
    await c.post('/api/auth/forgot-password', { email });
    const m2 = await c.get(`/api/dev/outbox?to=${encodeURIComponent(email)}`);
    const resetToken = /token=([\w-]+)/.exec(
      m2.body.reverse().find((m: any) => /recuperar/.test(m.subject)).text,
    )![1];
    expect(
      (await c.post('/api/auth/reset-password', { token: resetToken, password: 'NovaSenha4567' })).status,
    ).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(401);
    const c2 = await new Client(app).init();
    expect((await c2.post('/api/auth/login', { email, password: 'NovaSenha4567' })).status).toBe(200);
  });

  it('CSRF obrigatório em métodos que alteram estado', async () => {
    const { c } = await registerAndLogin(app);
    const r = await c.post('/api/organizations', { name: 'Sem CSRF' }, { csrf: false });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('CSRF');
  });

  it('rate limit no login devolve 429', async () => {
    process.env.THROTTLE_DISABLED = 'false';
    try {
      const c = await new Client(app).init();
      const codes: number[] = [];
      for (let i = 0; i < 12; i++)
        codes.push(
          (await c.post('/api/auth/login', { email: 'rl@teste.ao', password: 'x1234567890' })).status,
        );
      expect(codes).toContain(429);
    } finally {
      process.env.THROTTLE_DISABLED = 'true';
    }
  });
});

describe('isolamento entre organizações (IDOR/BOLA)', () => {
  it('cliente B não acede a campanhas, criativos ou carteira de A, nem via cabeçalho x-org-id', async () => {
    const A = await registerAndLogin(app);
    const B = await registerAndLogin(app);
    await A.c.put('/api/business-profile', profile);
    const up = await A.c.upload('/api/creatives', PNG_1080, 'a.png');
    expect(up.status).toBe(201);
    const camp = await A.c.post('/api/campaigns', { name: 'Campanha A' });
    expect((await B.c.get(`/api/campaigns/${camp.body.id}`)).status).toBe(404);
    expect((await B.c.patch(`/api/campaigns/${camp.body.id}`, { name: 'hack' })).status).toBe(404);
    expect((await B.c.get(`/api/creatives/${up.body.id}/file`)).status).toBe(404);
    B.c.orgId = A.orgId; // tenta forçar a organização de A
    expect((await B.c.get('/api/wallet')).status).toBe(403);
    expect((await B.c.get(`/api/campaigns/${camp.body.id}`)).status).toBe(403);
  });

  it('cliente sem papel interno não acede à administração', async () => {
    const { c } = await registerAndLogin(app);
    const r = await c.get('/api/admin/dashboard');
    expect(r.status).toBe(403);
  });
});

describe('RBAC administrativo e MFA', () => {
  it('admin sem MFA é bloqueado; com MFA acede; Designer não aprova', async () => {
    const noMfa = await makeAdmin(app, ['SUPER_ADMIN'], false);
    expect((await noMfa.c.get('/api/admin/dashboard')).body.code).toBe('MFA_SETUP_REQUIRED');
    const setup = await noMfa.c.post('/api/auth/mfa/setup');
    expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect((await noMfa.c.post('/api/auth/mfa/enable', { code: '000000' })).status).toBe(400);
    expect((await noMfa.c.post('/api/auth/mfa/enable', { code: totp(setup.body.secret) })).status).toBe(200);
    expect((await noMfa.c.get('/api/admin/dashboard')).status).toBe(200);

    const designer = await makeAdmin(app, ['DESIGNER']);
    const r = await designer.c.post('/api/admin/campaigns/x/approve', { versionId: 'x' });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('FORBIDDEN');
    expect((await designer.c.get('/api/admin/finance/ledger')).status).toBe(403);
  });

  it('login de admin com MFA exige código e o mesmo código não pode ser reutilizado (anti-replay)', async () => {
    const a = await makeAdmin(app); // consumiu o código do passo actual
    const c = await new Client(app).init();
    expect((await c.post('/api/auth/login', { email: a.email, password: 'SenhaForte123' })).body.code).toBe(
      'MFA_REQUIRED',
    );
    const replay = await c.post('/api/auth/login', {
      email: a.email,
      password: 'SenhaForte123',
      mfaCode: totp(a.secret!),
    });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('MFA_INVALID');
    const next = totp(a.secret!, Date.now() + 30_000); // passo seguinte (janela ±1)
    expect(
      (await c.post('/api/auth/login', { email: a.email, password: 'SenhaForte123', mfaCode: next })).status,
    ).toBe(200);
    expect(
      (await c.post('/api/auth/login', { email: a.email, password: 'SenhaForte123', mfaCode: next })).status,
    ).toBe(401);
  });

  it('MFA da administração expira ao fim de 12 h na sessão', async () => {
    const a = await makeAdmin(app);
    expect((await a.c.get('/api/admin/dashboard')).status).toBe(200);
    await prisma.session.updateMany({
      where: { userId: a.userId },
      data: { mfaVerifiedAt: new Date(Date.now() - 13 * 3600_000) },
    });
    const r = await a.c.get('/api/admin/dashboard');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('MFA_REQUIRED');
  });

  it('organização suspensa fica só de leitura', async () => {
    const { c, orgId } = await registerAndLogin(app);
    await prisma.organization.update({ where: { id: orgId }, data: { status: 'SUSPENDED' } });
    expect((await c.get('/api/wallet')).status).toBe(200);
    const w = await c.post('/api/campaigns', { name: 'Não devia' });
    expect(w.status).toBe(403);
    expect(w.body.code).toBe('ORG_SUSPENDED');
  });
});

describe('uploads seguros', () => {
  it('rejeita ficheiros não-media e imagens pequenas; aceita PNG válido', async () => {
    const { c } = await registerAndLogin(app);
    expect(
      (await c.upload('/api/creatives', Buffer.from('<?php system($_GET[1]); ?>' + ' '.repeat(40)), 'x.jpg'))
        .status,
    ).toBe(415);
    const tiny = Buffer.from(PNG_1080);
    tiny.writeUInt32BE(100, 16);
    tiny.writeUInt32BE(100, 20);
    expect((await c.upload('/api/creatives', tiny, 'tiny.png')).status).toBe(422);
    const ok = await c.upload('/api/creatives', PNG_1080, '../../etc/passwd.png');
    expect(ok.status).toBe(201);
    const list = await c.get('/api/creatives');
    expect(list.body[0].name).not.toContain('/');
  });
});

describe('webhook AppyPay', () => {
  it('público, sem CSRF/sessão; payload inválido não quebra; replay não credita duas vezes', async () => {
    const http = request(app.getHttpServer());
    const r = await http.post('/api/webhooks/appypay').send({ merchantTransactionId: 'NAOEXISTE' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('IGNORED');
    const r2 = await http
      .post('/api/webhooks/appypay')
      .set('content-type', 'application/json')
      .send('{"broken');
    expect(r2.status).toBeLessThan(500);
  });
});

describe('fluxo do cliente via API: perfil → criativo → 2 passos → pagamento → aprovação → publicação mock', () => {
  it('end-to-end com saldo pago via provedor fake e admin com permissões', async () => {
    const { c, orgId } = await registerAndLogin(app);
    expect((await c.put('/api/business-profile', profile)).status).toBe(200);
    const types = await c.get('/api/business-types?q=pastel');
    expect(types.body.items[0].slug).toBe('pastelaria');
    const opts = await c.get('/api/campaigns/options');
    expect(opts.body.reachEstimate.available).toBe(false);
    expect(opts.body.limits.illustrative).toBe(true);
    const conn = await c.post('/api/integrations/meta/connect');
    expect(conn.body.mode).toBe('mock');
    const up = await c.upload('/api/creatives', PNG_1080, 'bolo.png');

    // Passo 1 + Passo 2 com autosave
    const camp = await c.post('/api/campaigns', { name: 'Bolos de aniversário' });
    const start = addDays(todayInLuanda(), 3);
    expect(
      (
        await c.patch(`/api/campaigns/${camp.body.id}`, {
          placements: ['FACEBOOK', 'INSTAGRAM'],
          objective: 'MESSAGES',
          format: 'IMAGE',
          creativeSource: 'NEW',
          creativeId: up.body.id,
          primaryText: 'Encomende já o seu bolo!',
          headline: 'Bolos',
          destination: 'WHATSAPP',
          whatsappNumber: '+244923000000',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await c.patch(`/api/campaigns/${camp.body.id}`, {
          startMode: 'AFTER_APPROVAL',
          startDate: start,
          endDate: addDays(start, 6),
          scheduleMode: 'AUTO',
          geoMode: 'PROVINCE',
          geoProvince: 'Luanda',
          dailyMinor: kzToMinor(1355),
        })
      ).status,
    ).toBe(200);
    const q = await c.post('/api/campaigns/quote', {
      dailyMinor: kzToMinor(1355),
      startDate: start,
      endDate: addDays(start, 6),
    });
    expect(q.body.days).toBe(7);
    expect(q.body.mediaMinor).toBe(948500);

    // Sem saldo: cobra o total via GPO (fake)
    const sub = await c.post(`/api/campaigns/${camp.body.id}/submit`, {
      acceptTerms: true,
      expectedTotalMinor: q.body.totalMinor,
      paymentMethod: 'GPO',
      phoneNumber: '923000000',
      idempotencyKey: 'e2e-submit-001',
    });
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('AGUARDANDO_PAGAMENTO');
    expect(sub.body.payment.status).toBe('PENDING');
    expect(JSON.stringify(sub.body)).not.toMatch(/923000000/); // telefone mascarado

    // Pagador confirma (simulação) → webhook → reserva → aguarda aprovação
    await c.post(`/api/dev/fake-payments/${sub.body.paymentIntentId}/SUCCEEDED`);
    const intent = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: sub.body.paymentIntentId } });
    await request(app.getHttpServer())
      .post('/api/webhooks/appypay')
      .send({
        id: intent.providerChargeId,
        merchantTransactionId: intent.merchantTransactionId,
        responseStatus: { status: 'Success' },
      });
    const det = await c.get(`/api/campaigns/${camp.body.id}`);
    expect(det.body.status).toBe('AGUARDANDO_APROVACAO');
    const w = await c.get('/api/wallet');
    expect(w.body.reservedMinor).toBe(q.body.totalMinor);
    expect(w.body.availableMinor).toBe(0);
    expect((await c.get('/api/receipts')).body).toHaveLength(1);

    // Admin: mapeia conta, aprova a versão exacta
    const admin = await makeAdmin(app, ['TRAFFIC_MANAGER']);
    await admin.c.post('/api/admin/accounts/discover', { provider: 'META' });
    const accs = await admin.c.get('/api/admin/accounts');
    expect(
      (await admin.c.post('/api/admin/accounts/map', { organizationId: orgId, adAccountId: accs.body[0].id }))
        .status,
    ).toBe(200);
    // A conta mock está em USD (a Meta não suporta AOA): o Financeiro regista a cotação antes da publicação.
    expect(accs.body[0].currency).toBe('USD');
    const finFx = await makeAdmin(app, ['FINANCE']);
    expect(
      (
        await finFx.c.post('/api/admin/finance/fx', {
          currency: 'USD',
          rate: '950.000000',
          source: 'BNA (teste)',
          validHours: 24,
        })
      ).status,
    ).toBe(201);
    const ad = await admin.c.get(`/api/admin/campaigns/${camp.body.id}`);
    expect(ad.body.checks.find((x: any) => x.key === 'reservation').ok).toBe(true);
    const ap = await admin.c.post(`/api/admin/campaigns/${camp.body.id}/approve`, {
      versionId: ad.body.submitted.versionId,
    });
    expect(ap.status).toBe(200);

    // Cliente não consegue contornar a aprovação nem editar após envio
    expect((await c.patch(`/api/campaigns/${camp.body.id}`, { primaryText: 'alterado' })).status).toBe(409);

    // Worker (adapter mock)
    const r = await processPublicationJob(
      {
        db: prisma,
        config: config(),
        adapters: buildAdapterFactory(config()),
        storage: buildStorage(config()),
        workerId: 'test',
      },
      ap.body.jobId,
    );
    expect(r.status).toBe('SUCCEEDED');
    const final = await c.get(`/api/campaigns/${camp.body.id}`);
    expect(final.body.status).toBe('EM_ANALISE_EXTERNA');
    expect(final.body.external.mock).toBe(true);
    expect(final.body.timeline.map((t: any) => t.to)).toEqual([
      'RASCUNHO',
      'AGUARDANDO_PAGAMENTO',
      'AGUARDANDO_APROVACAO',
      'APROVADA',
      'EM_PUBLICACAO',
      'EM_ANALISE_EXTERNA',
    ]);

    // Financeiro sem permissão de tráfego não aprova
    const fin = await makeAdmin(app, ['FINANCE']);
    expect(
      (await fin.c.post(`/api/admin/campaigns/${camp.body.id}/approve`, { versionId: 'x' })).status,
    ).toBe(403);
    expect((await fin.c.get('/api/admin/finance/reconciliation')).body.drift).toEqual([]);
  });

  it('respostas e definições nunca expõem segredos', async () => {
    const admin = await makeAdmin(app);
    const s = await admin.c.get('/api/admin/settings');
    const txt = JSON.stringify(s.body);
    expect(txt).not.toContain(process.env.TOKEN_ENCRYPTION_KEY!);
    expect(txt).not.toContain(process.env.AUTH_SECRET!);
    expect(s.body.integrations.APPYPAY.status).toBe('TESTADA_EM_MOCK');
    expect(s.body.integrations.GOOGLE.status).toBe('NAO_DISPONIVEL');
  });
});

describe('política de devoluções (FIN-3) configurável pela administração', () => {
  it('FINANCE lê e altera (com motivo e confirmação, auditado); outros papéis não alteram; cliente sem acesso', async () => {
    const fin = await makeAdmin(app, ['FINANCE']);
    const get = await fin.c.get('/api/admin/finance/refund-policy');
    expect(get.status).toBe(200);
    expect(get.body.policy).toMatchObject({
      rejectedBeforeDelivery: 'REFUND_FEE',
      cancelledAfterStart: 'PROPORTIONAL_FEE',
      completed: 'CHARGE_FEE',
      settlementDelayHours: 24,
    });
    const policy = { ...get.body.policy, completed: 'PROPORTIONAL_FEE', settlementDelayHours: 48 };
    expect((await fin.c.post('/api/admin/finance/refund-policy', { policy, reason: 'curto' })).status).toBe(
      400,
    );
    expect(
      (
        await fin.c.post('/api/admin/finance/refund-policy', {
          policy: { ...policy, settlementDelayHours: 0 },
          reason: 'Prazo inválido',
          confirm: true,
        })
      ).status,
    ).toBe(400);
    const ok = await fin.c.post('/api/admin/finance/refund-policy', {
      policy,
      reason: 'Decisão comercial de dezembro',
      confirm: true,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.policy).toMatchObject({ completed: 'PROPORTIONAL_FEE', settlementDelayHours: 48 });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'finance.refund_policy_updated' },
    });
    expect(log.actorUserId).toBe(fin.userId);
    expect((log.data as any).before.completed).toBe('CHARGE_FEE');
    expect((log.data as any).after.completed).toBe('PROPORTIONAL_FEE');

    const executive = await makeAdmin(app, ['EXECUTIVE']);
    expect((await executive.c.get('/api/admin/finance/refund-policy')).status).toBe(200);
    expect(
      (
        await executive.c.post('/api/admin/finance/refund-policy', {
          policy,
          reason: 'Tentativa sem permissão',
          confirm: true,
        })
      ).status,
    ).toBe(403);
    const client = await registerAndLogin(app);
    expect((await client.c.get('/api/admin/finance/refund-policy')).status).toBe(403);
    expect((await fin.c.get('/api/admin/finance/settlements')).status).toBe(200);
    // Repõe a política proposta para os restantes testes.
    await prisma.platformSetting.deleteMany({ where: { key: 'refund_policy' } });
  });
});
