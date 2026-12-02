import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createPaymentIntentTx,
  dispatchCharge,
  handleAppyPayWebhook,
  ledgerBalances,
  pollPendingPayments,
  reconcileWallet,
  verifyAndSettle,
  submitCampaign,
} from '@pm2/domain';
import { IntegrationError, PaymentProvider, extractWebhookIdentifiers } from '@pm2/integrations';
import { draftCampaign, fakeProvider, makeOrg, prisma, resetDb, TOTAL_7D } from './helpers';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function topupIntent(
  provider: PaymentProvider,
  orgId: string,
  userId: string,
  amountMinor = 500_000,
  key = 'k-' + Math.random(),
) {
  const id = await prisma.$transaction((tx) =>
    createPaymentIntentTx(tx, provider, {
      organizationId: orgId,
      userId,
      purpose: 'TOPUP',
      amountMinor,
      method: 'GPO',
      phoneNumber: '923000000',
      idempotencyKey: key,
    }),
  );
  return dispatchCharge(prisma, provider, id, '923000000');
}

function webhook(body: object) {
  const raw = JSON.stringify(body);
  return extractWebhookIdentifiers(JSON.parse(raw), raw);
}

describe('AppyPay (provedor fake hermético) — confirmação e idempotência', () => {
  it('pendente não credita; confirmação credita uma única vez com webhooks repetidos e concorrentes', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const intent = await topupIntent(p, org.id, user.id);
    expect(intent.status).toBe('PENDING');
    const ids = webhook({
      id: intent.providerChargeId,
      merchantTransactionId: intent.merchantTransactionId,
      responseStatus: { status: 'Pending' },
    });
    expect((await handleAppyPayWebhook(prisma, p, ids, {})).outcome).toBe('PENDING');
    expect((await ledgerBalances(prisma, org.id)).available).toBe(0);

    await p.simulate(intent.providerChargeId!, 'SUCCEEDED');
    const body = {
      id: intent.providerChargeId,
      merchantTransactionId: intent.merchantTransactionId,
      responseStatus: { status: 'Success' },
    };
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => handleAppyPayWebhook(prisma, p, webhook(body), body)),
    );
    expect(results.filter((r) => r.status === 'DUPLICATE').length).toBeGreaterThanOrEqual(1);
    // replays com corpo diferente (ex.: campo extra) também não creditam duas vezes
    await handleAppyPayWebhook(prisma, p, webhook({ ...body, extra: 1 }), body);
    expect((await ledgerBalances(prisma, org.id)).available).toBe(500_000);
    expect(await prisma.ledgerEntry.count({ where: { type: 'TOPUP' } })).toBe(1);
    expect(await prisma.receipt.count({ where: { organizationId: org.id } })).toBe(1);
    expect((await reconcileWallet(prisma, org.id)).drift).toBe(false);
  });

  it('o conteúdo do webhook é ignorado: "Success" no corpo sem confirmação oficial não credita', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const intent = await topupIntent(p, org.id, user.id);
    await handleAppyPayWebhook(
      prisma,
      p,
      webhook({
        id: intent.providerChargeId,
        merchantTransactionId: intent.merchantTransactionId,
        responseStatus: { status: 'Success' },
        amount: 999999,
      }),
      {},
    );
    expect((await ledgerBalances(prisma, org.id)).available).toBe(0);
  });

  it('valor divergente vai para reconciliação (MISMATCH) sem crédito', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const intent = await topupIntent(p, org.id, user.id);
    await p.simulate(intent.providerChargeId!, 'SUCCEEDED', 100);
    expect(await verifyAndSettle(prisma, p, intent.id, 'POLL')).toBe('MISMATCH');
    expect((await ledgerBalances(prisma, org.id)).available).toBe(0);
    expect((await prisma.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).status).toBe(
      'MISMATCH',
    );
    expect(await prisma.notification.count({ where: { type: 'admin.payment.mismatch' } })).toBe(1);
  });

  it('fora de ordem: falha depois de sucesso não reverte; webhook desconhecido é ignorado', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const intent = await topupIntent(p, org.id, user.id);
    await p.simulate(intent.providerChargeId!, 'SUCCEEDED');
    expect(await verifyAndSettle(prisma, p, intent.id, 'WEBHOOK')).toBe('CONFIRMED');
    await p.simulate(intent.providerChargeId!, 'FAILED');
    expect(await verifyAndSettle(prisma, p, intent.id, 'WEBHOOK')).toBe('ALREADY_CONFIRMED');
    expect(
      (await handleAppyPayWebhook(prisma, p, webhook({ merchantTransactionId: 'NAOEXISTE' }), {})).status,
    ).toBe('IGNORED');
    expect((await ledgerBalances(prisma, org.id)).available).toBe(500_000);
  });

  it('expiração/falha terminal marca intenção e não credita', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const intent = await topupIntent(p, org.id, user.id);
    await p.simulate(intent.providerChargeId!, 'EXPIRED');
    expect(await verifyAndSettle(prisma, p, intent.id, 'POLL')).toBe('FAILED');
    expect((await prisma.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).status).toBe(
      'EXPIRED',
    );
  });

  it('timeout na criação: UNKNOWN, sem nova cobrança e sem consultas não documentadas; o webhook (com id) reconcilia', async () => {
    const base = fakeProvider();
    let creates = 0;
    const queried: string[] = [];
    const flaky: PaymentProvider = {
      name: 'FAKE',
      environment: 'fake',
      enabledMethods: () => base.enabledMethods(),
      async createCharge(i) {
        creates++;
        await base.createCharge(i); // chegou ao fornecedor…
        throw new IntegrationError('sem resposta', 'TIMEOUT_UNKNOWN', 'FAKE'); // …mas a resposta perdeu-se
      },
      getCharge: (r) => {
        queried.push(r.providerChargeId);
        return base.getCharge(r);
      },
    };
    const { org, user } = await makeOrg();
    const intent = await topupIntent(flaky, org.id, user.id);
    expect(intent.status).toBe('UNKNOWN');
    expect(intent.providerChargeId).toBeNull();
    await dispatchCharge(prisma, flaky, intent.id, '923000000'); // não repete
    expect(creates).toBe(1);
    await prisma.paymentIntent.update({ where: { id: intent.id }, data: { nextPollAt: new Date(0) } });
    expect((await pollPendingPayments(prisma, flaky))[intent.id]).toBe('UNKNOWN'); // sem id → não consulta
    expect(queried).toEqual([]);
    const chargeId = `FAKE-${intent.merchantTransactionId}`;
    await base.simulate(chargeId, 'SUCCEEDED');
    // webhook forjado com id de OUTRA cobrança paga não credita (merchantTransactionId tem de coincidir)
    const other = await topupIntent(base, org.id, user.id, 777_00, 'outra');
    await base.simulate(other.providerChargeId!, 'SUCCEEDED');
    const forged = await handleAppyPayWebhook(
      prisma,
      flaky,
      webhook({ id: other.providerChargeId, merchantTransactionId: intent.merchantTransactionId }),
      {},
    );
    expect(forged.outcome).toBe('MISMATCH');
    await prisma.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'UNKNOWN', lastError: null },
    });
    // webhook legítimo: id + merchantTransactionId → consulta oficial → crédito
    const r = await handleAppyPayWebhook(
      prisma,
      flaky,
      webhook({
        id: chargeId,
        merchantTransactionId: intent.merchantTransactionId,
        responseStatus: { status: 'Success', code: 100 },
      }),
      {},
    );
    expect(r.outcome).toBe('CONFIRMED');
    expect(
      (await prisma.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).providerChargeId,
    ).toBe(chargeId);
    expect((await ledgerBalances(prisma, org.id)).available).toBe(500_000);
  });

  it('REF: referência de 9 dígitos gerada e persistida antes do envio; dueDate = validade da intenção', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const id = await prisma.$transaction((tx) =>
      createPaymentIntentTx(tx, p, {
        organizationId: org.id,
        userId: user.id,
        purpose: 'TOPUP',
        amountMinor: 10000,
        method: 'REF',
        idempotencyKey: 'ref-1',
      }),
    );
    const before = await prisma.paymentIntent.findUniqueOrThrow({ where: { id } });
    expect(before.referenceNumber).toMatch(/^[1-9]\d{8}$/);
    expect(before.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 71 * 3600_000);
    const after = await dispatchCharge(prisma, p, id);
    expect(after.referenceNumber).toBe(before.referenceNumber);
    expect(after.referenceEntity).toBeTruthy();
  });

  it('chave idempotente evita intenções duplicadas', async () => {
    const p = fakeProvider();
    const { org, user } = await makeOrg();
    const a = await prisma.$transaction((tx) =>
      createPaymentIntentTx(tx, p, {
        organizationId: org.id,
        userId: user.id,
        purpose: 'TOPUP',
        amountMinor: 10000,
        method: 'REF',
        idempotencyKey: 'same-key-1',
      }),
    );
    const b = await prisma.$transaction((tx) =>
      createPaymentIntentTx(tx, p, {
        organizationId: org.id,
        userId: user.id,
        purpose: 'TOPUP',
        amountMinor: 10000,
        method: 'REF',
        idempotencyKey: 'same-key-1',
      }),
    );
    expect(a).toBe(b);
  });

  it('pagamento de campanha cobra apenas o valor em falta e, confirmado, reserva e envia para aprovação', async () => {
    const p = fakeProvider();
    const { org, user, creative } = await makeOrg({ balanceKz: 1000 });
    const c = await draftCampaign(org.id, user.id, creative.id);
    const r = await submitCampaign(
      prisma,
      {
        organizationId: org.id,
        campaignId: c.id,
        userId: user.id,
        expectedTotalMinor: TOTAL_7D,
        paymentMethod: 'GPO',
        idempotencyKey: 'submit-1',
      },
      (tx, amount, versionId) =>
        createPaymentIntentTx(tx, p, {
          organizationId: org.id,
          userId: user.id,
          purpose: 'CAMPAIGN',
          amountMinor: amount,
          method: 'GPO',
          phoneNumber: '923000000',
          idempotencyKey: 'submit-1',
          campaignId: c.id,
          campaignVersionId: versionId,
        }),
    );
    expect(r.status).toBe('AGUARDANDO_PAGAMENTO');
    expect(r.amountDueMinor).toBe(TOTAL_7D - 100_000);
    const intent = await dispatchCharge(prisma, p, r.paymentIntentId!, '923000000');
    expect(await prisma.externalCampaignObject.count()).toBe(0);
    await p.simulate(intent.providerChargeId!, 'SUCCEEDED');
    expect(await verifyAndSettle(prisma, p, intent.id, 'WEBHOOK')).toBe('CONFIRMED');
    const camp = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(camp.status).toBe('AGUARDANDO_APROVACAO');
    expect(await ledgerBalances(prisma, org.id)).toEqual({ available: 0, reserved: TOTAL_7D });
    expect(await prisma.publicationJob.count()).toBe(0); // pagamento NÃO publica
  });

  it('falha do pagamento de campanha devolve a campanha a rascunho', async () => {
    const p = fakeProvider();
    const { org, user, creative } = await makeOrg();
    const c = await draftCampaign(org.id, user.id, creative.id);
    const r = await submitCampaign(
      prisma,
      {
        organizationId: org.id,
        campaignId: c.id,
        userId: user.id,
        expectedTotalMinor: TOTAL_7D,
        paymentMethod: 'REF',
        idempotencyKey: 'submit-2',
      },
      (tx, amount, versionId) =>
        createPaymentIntentTx(tx, p, {
          organizationId: org.id,
          userId: user.id,
          purpose: 'CAMPAIGN',
          amountMinor: amount,
          method: 'REF',
          idempotencyKey: 'submit-2',
          campaignId: c.id,
          campaignVersionId: versionId,
        }),
    );
    const intent = await dispatchCharge(prisma, p, r.paymentIntentId!);
    expect(intent.referenceEntity).toBeTruthy();
    await p.simulate(intent.providerChargeId!, 'CANCELLED');
    await verifyAndSettle(prisma, p, intent.id, 'POLL');
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('RASCUNHO');
  });
});
