import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { computeSettlement, DEFAULT_REFUND_POLICY, RefundPolicy } from '@pm2/contracts';
import {
  approveCampaign,
  cancelCampaign,
  consumedByRubric,
  ledgerBalances,
  processPublicationJob,
  reconcileCampaign,
  reconcileWallet,
  refundConsumed,
  rejectCampaign,
  runSettlement,
  settleDue,
  submitCampaign,
  syncCampaign,
  unbalancedEntries,
} from '@pm2/domain';
import { AdPlatformAdapter } from '@pm2/integrations';
import {
  config,
  draftCampaign,
  makeOrg,
  MockMetaAdapter,
  prisma,
  resetDb,
  storage,
  TOTAL_7D,
} from './helpers';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const START = 2_000_000; // 20 000 Kz em cêntimos
const H = 3600_000;

async function setPolicy(p: Partial<RefundPolicy>) {
  const value = { ...DEFAULT_REFUND_POLICY, ...p };
  await prisma.platformSetting.upsert({
    where: { key: 'refund_policy' },
    update: { value },
    create: { key: 'refund_policy', value },
  });
}

async function submitted() {
  const ctx = await makeOrg({ balanceKz: 20000 });
  const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id);
  const r = await submitCampaign(
    prisma,
    {
      organizationId: ctx.org.id,
      campaignId: c.id,
      userId: ctx.user.id,
      expectedTotalMinor: TOTAL_7D,
      idempotencyKey: 'sub-' + c.id,
    },
    async () => {
      throw new Error('não devia criar cobrança');
    },
  );
  return { ...ctx, campaignId: c.id, versionId: r.versionId };
}

function deps(adapter: AdPlatformAdapter, now?: Date) {
  return {
    db: prisma,
    config: config() as any,
    adapters: () => adapter,
    storage: storage(),
    workerId: 'test-worker',
    ...(now ? { now: () => now } : {}),
  };
}

/** Publica (mock): objectos criados e activados; a taxa PM2.0 é consumida na activação. */
async function published(mock = new MockMetaAdapter()) {
  const s = await submitted();
  const a = await approveCampaign(prisma, {
    campaignId: s.campaignId,
    versionId: s.versionId,
    adminId: s.user.id,
  });
  expect((await processPublicationJob(deps(mock), a.jobId)).status).toBe('SUCCEEDED');
  return { ...s, mock };
}

async function reservationOf(campaignId: string) {
  return prisma.reservation.findFirstOrThrow({ where: { campaignId } });
}

async function settlementOf(campaignId: string) {
  return prisma.campaignSettlement.findFirstOrThrow({ where: { campaignId } });
}

/** Valor esperado segundo a política contratada (congelada na reserva) e a regra fiscal da versão. */
async function expected(campaignId: string, spendAoa: number) {
  const res = await reservationOf(campaignId);
  const st = await settlementOf(campaignId);
  const v = await prisma.campaignVersion.findUniqueOrThrow({ where: { id: res.campaignVersionId } });
  const rule = await prisma.feeRule.findUniqueOrThrow({ where: { id: v.feeRuleId! } });
  return computeSettlement({
    case: st.settlementCase as any,
    policy: res.refundPolicy as any,
    mediaMinor: Number(res.mediaMinor),
    feeMinor: Number(res.feeMinor),
    taxMinor: Number(res.taxMinor),
    reconciledSpendMinor: spendAoa,
    taxRule: { taxBps: rule.taxBps, taxBase: rule.taxBase as any },
  });
}

async function assertLedgerHealthy(orgId: string) {
  expect((await ledgerBalances(prisma, orgId)).reserved).toBe(0);
  expect((await reconcileWallet(prisma, orgId)).drift).toBe(false);
  expect(await unbalancedEntries(prisma)).toEqual([]);
}

describe('FIN-3 — política de devoluções via ledger', () => {
  it('rejeitada antes de iniciar (Puro Marketing): devolução integral imediata, auditada', async () => {
    const s = await submitted();
    await rejectCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
      reason: 'Conteúdo enganoso',
    });
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: START, reserved: 0 });
    const st = await settlementOf(s.campaignId);
    expect(st).toMatchObject({
      status: 'SETTLED',
      settlementCase: 'REJECTED_BEFORE_DELIVERY',
      treatment: 'REFUND_FEE',
    });
    expect(Number(st.refundMinor)).toBe(TOTAL_7D);
    expect(
      await prisma.auditLog.count({ where: { action: 'campaign.settled', targetId: s.campaignId } }),
    ).toBe(1);
    await assertLedgerHealthy(s.org.id);
  });

  it('rejeitada pela plataforma antes da veiculação: taxa já cobrada é devolvida só após reconciliação', async () => {
    const s = await published();
    const res0 = await reservationOf(s.campaignId);
    expect((await consumedByRubric(prisma, res0.id)).fee).toBe(Number(res0.feeMinor)); // cobrada na activação
    s.mock.status = 'REJECTED';
    s.mock.delivered = false;
    const t0 = new Date();
    expect((await syncCampaign(deps(s.mock, t0), s.campaignId)).status).toBe('REJEITADA_EXTERNA');
    const st0 = await settlementOf(s.campaignId);
    expect(st0.status).toBe('PENDING');
    const before = await ledgerBalances(prisma, s.org.id);
    // Antes do prazo de reporte: nada é devolvido.
    expect((await runSettlement(deps(s.mock, new Date(t0.getTime() + 2 * H)), st0.id)).status).toBe(
      'WAITING',
    );
    expect(await ledgerBalances(prisma, s.org.id)).toEqual(before);
    // Depois do prazo e da leitura final (gasto 0): devolução integral, incluindo a taxa.
    expect((await runSettlement(deps(s.mock, new Date(t0.getTime() + 25 * H)), st0.id)).status).toBe(
      'SETTLED',
    );
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: START, reserved: 0 });
    const st = await settlementOf(s.campaignId);
    expect(st.settlementCase).toBe('REJECTED_BEFORE_DELIVERY');
    expect(Number(st.reconciledSpendMinor)).toBe(0);
    expect((await consumedByRubric(prisma, res0.id)).fee).toBe(0);
    const refund = await prisma.ledgerEntry.findUniqueOrThrow({
      where: { idempotencyKey: `refund:${res0.id}:settlement` },
    });
    expect(refund.type).toBe('REFUND');
    expect(Number((await reservationOf(s.campaignId)).refundedMinor)).toBe(
      Number(res0.feeMinor) + Number(res0.taxMinor),
    );
    await assertLedgerHealthy(s.org.id);
  });

  it('cancelada antes da publicação: devolução integral imediata', async () => {
    const s = await submitted();
    await cancelCampaign(prisma, {
      campaignId: s.campaignId,
      actor: 'CLIENT',
      userId: s.user.id,
      organizationId: s.org.id,
      reason: 'mudei de ideias',
    });
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: START, reserved: 0 });
    expect(await settlementOf(s.campaignId)).toMatchObject({
      settlementCase: 'CANCELLED_BEFORE_DELIVERY',
      status: 'SETTLED',
    });
    await assertLedgerHealthy(s.org.id);
  });

  it('falha técnica da PM2.0 antes da veiculação: pausa, reconcilia e devolve integralmente', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const mock = new MockMetaAdapter({ failAt: 'ADSET', kind: 'PERMANENT' });
    expect((await processPublicationJob(deps(mock), a.jobId)).status).toBe('NEEDS_INTERVENTION');
    expect(
      await prisma.externalCampaignObject.count({ where: { campaignId: s.campaignId } }),
    ).toBeGreaterThan(0);
    // Só a administração pode registar falha técnica.
    await expect(
      cancelCampaign(prisma, {
        campaignId: s.campaignId,
        actor: 'CLIENT',
        userId: s.user.id,
        organizationId: s.org.id,
        reason: 'x',
        technicalFailure: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    mock.delivered = false;
    const t0 = new Date();
    const r = await cancelCampaign(
      prisma,
      {
        campaignId: s.campaignId,
        actor: 'ADMIN',
        userId: s.user.id,
        reason: 'Falha na publicação',
        technicalFailure: true,
        now: t0,
      },
      () => mock,
    );
    expect(r.pendingReconciliation).toBe(true);
    expect(mock.calls.some((c) => c.startsWith('pause:'))).toBe(true);
    expect((await ledgerBalances(prisma, s.org.id)).reserved).toBe(TOTAL_7D); // nada devolvido ainda
    await settleDue(deps(mock, new Date(t0.getTime() + 25 * H)));
    expect(await settlementOf(s.campaignId)).toMatchObject({
      settlementCase: 'TECHNICAL_FAILURE_BEFORE_DELIVERY',
      status: 'SETTLED',
    });
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: START, reserved: 0 });
    await assertLedgerHealthy(s.org.id);
  });

  it('falha técnica sem evidência é recusada', async () => {
    const s = await published();
    await expect(
      cancelCampaign(
        prisma,
        { campaignId: s.campaignId, actor: 'ADMIN', userId: s.user.id, reason: 'x', technicalFailure: true },
        () => s.mock,
      ),
    ).rejects.toMatchObject({ code: 'TECHNICAL_FAILURE_UNPROVEN' });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).not.toBe(
      'CANCELADA',
    );
  });

  it('cancelada depois de iniciar: devolve a mídia não consumida e cobra a taxa proporcional à entrega', async () => {
    const s = await published();
    s.mock.status = 'ACTIVE';
    const camp = await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } });
    const day3 = new Date(camp.startsAt!.getTime() + 2 * 86400_000 + H);
    // Entrega parcial: só o primeiro dia teve veiculação antes do cancelamento.
    s.mock.deliveryUntil = camp.startsAt!.toISOString().slice(0, 10);
    await syncCampaign(deps(s.mock, day3), s.campaignId);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe('ACTIVA');
    await cancelCampaign(
      prisma,
      { campaignId: s.campaignId, actor: 'ADMIN', userId: s.user.id, reason: 'Pedido do cliente', now: day3 },
      () => s.mock,
    );
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe(
      'CANCELADA',
    );
    const st0 = await settlementOf(s.campaignId);
    const before = await ledgerBalances(prisma, s.org.id);
    // A plataforma ainda reporta veiculação: reenvia a pausa e adia (sem devolução).
    const r1 = await runSettlement(deps(s.mock, new Date(day3.getTime() + 25 * H)), st0.id);
    expect(r1.status).toBe('WAITING');
    expect(await ledgerBalances(prisma, s.org.id)).toEqual(before);
    s.mock.status = 'PAUSED';
    expect((await runSettlement(deps(s.mock, new Date(day3.getTime() + 26 * H)), st0.id)).status).toBe(
      'SETTLED',
    );

    const st = await settlementOf(s.campaignId);
    expect(st.settlementCase).toBe('CANCELLED_AFTER_START');
    expect(st.treatment).toBe('PROPORTIONAL_FEE');
    const spend = Number(st.reconciledSpendMinor);
    expect(spend).toBeGreaterThan(0);
    expect(st.platformCurrency).toBe('USD');
    const exp = await expected(s.campaignId, spend);
    const res = await reservationOf(s.campaignId);
    expect(Number(st.feeChargeMinor)).toBe(exp.feeChargeMinor);
    expect(exp.feeChargeMinor).toBeLessThan(Number(res.feeMinor));
    expect(Number(st.mediaChargeMinor)).toBe(spend);
    expect(Number(st.refundMinor)).toBe(exp.refundMinor);
    const cur = await consumedByRubric(prisma, res.id);
    expect(cur).toEqual({ media: spend, fee: exp.feeChargeMinor, tax: exp.taxChargeMinor });
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({
      available: START - spend - exp.feeChargeMinor - exp.taxChargeMinor,
      reserved: 0,
    });
    await assertLedgerHealthy(s.org.id);
  });

  it('concluída normalmente: reconcilia o investimento, liberta o não consumido e mantém a taxa contratada', async () => {
    const s = await published();
    s.mock.status = 'ACTIVE';
    const camp = await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } });
    await syncCampaign(deps(s.mock, new Date(camp.startsAt!.getTime() + H)), s.campaignId);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe('ACTIVA');
    s.mock.deliveryUntil = camp.startsAt!.toISOString().slice(0, 10);
    const end = new Date(camp.endsAt!.getTime() + H);
    expect((await syncCampaign(deps(s.mock, end), s.campaignId)).status).toBe('CONCLUIDA');
    expect((await ledgerBalances(prisma, s.org.id)).reserved).toBeGreaterThan(0);
    expect((await settleDue(deps(s.mock, new Date(end.getTime() + 1 * H)))).length).toBe(0); // ainda no prazo
    await settleDue(deps(s.mock, new Date(end.getTime() + 25 * H)));
    const st = await settlementOf(s.campaignId);
    expect(st).toMatchObject({ status: 'SETTLED', settlementCase: 'COMPLETED', treatment: 'CHARGE_FEE' });
    const res = await reservationOf(s.campaignId);
    const spend = Number(st.reconciledSpendMinor);
    expect(Number(st.feeChargeMinor)).toBe(Number(res.feeMinor));
    expect(Number(st.refundMinor)).toBe((await expected(s.campaignId, spend)).refundMinor);
    expect(Number(st.mediaChargeMinor)).toBe(Math.min(spend, Number(res.mediaMinor)));
    await assertLedgerHealthy(s.org.id);
  });

  it('período terminado ainda em análise externa (sem veiculação): devolução integral', async () => {
    const s = await published();
    s.mock.delivered = false; // continua IN_REVIEW
    const camp = await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } });
    const end = new Date(camp.endsAt!.getTime() + H);
    expect((await syncCampaign(deps(s.mock, end), s.campaignId)).status).toBe('CONCLUIDA');
    await settleDue(deps(s.mock, new Date(end.getTime() + 25 * H)));
    expect(await settlementOf(s.campaignId)).toMatchObject({
      settlementCase: 'COMPLETED_WITHOUT_DELIVERY',
      status: 'SETTLED',
    });
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: START, reserved: 0 });
    await assertLedgerHealthy(s.org.id);
  });

  it('idempotência e protecção contra duplicação (repetição e concorrência)', async () => {
    const s = await published();
    s.mock.status = 'REJECTED';
    s.mock.delivered = false;
    const t0 = new Date();
    await syncCampaign(deps(s.mock, t0), s.campaignId);
    const st = await settlementOf(s.campaignId);
    const later = deps(s.mock, new Date(t0.getTime() + 25 * H));
    const results = await Promise.allSettled([
      runSettlement(later, st.id),
      runSettlement(later, st.id),
      runSettlement(later, st.id),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled').map((r: any) => r.value.status);
    expect(ok.filter((x) => x === 'SETTLED')).toHaveLength(1);
    expect(await runSettlement(later, st.id)).toEqual({ status: 'ALREADY_SETTLED' });
    await settleDue(later);
    await reconcileCampaign(later, s.campaignId, s.user.id);
    const res = await reservationOf(s.campaignId);
    for (const kind of ['refund', 'release'])
      expect(
        await prisma.ledgerEntry.count({ where: { idempotencyKey: `${kind}:${res.id}:settlement` } }),
      ).toBe(1);
    expect(await prisma.campaignSettlement.count({ where: { campaignId: s.campaignId } })).toBe(1);
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: START, reserved: 0 });
    await assertLedgerHealthy(s.org.id);
  });

  it('nunca devolve antes de reconciliar: falha da leitura final bloqueia sem movimentos', async () => {
    const s = await published();
    s.mock.status = 'REJECTED';
    const t0 = new Date();
    await syncCampaign(deps(s.mock, t0), s.campaignId);
    const st = await settlementOf(s.campaignId);
    const before = await ledgerBalances(prisma, s.org.id);
    const entries = await prisma.ledgerEntry.count();
    s.mock.failInsights = true;
    const r = await runSettlement(deps(s.mock, new Date(t0.getTime() + 25 * H)), st.id);
    expect(r.status).toBe('BLOCKED');
    expect(await prisma.ledgerEntry.count()).toBe(entries);
    expect(await ledgerBalances(prisma, s.org.id)).toEqual(before);
    expect(await settlementOf(s.campaignId)).toMatchObject({ status: 'PENDING', attempts: 1 });
    // Liquidação manual da administração respeita as mesmas regras.
    expect(
      (await reconcileCampaign(deps(s.mock, new Date(t0.getTime() + 25 * H)), s.campaignId, s.user.id))
        .results[0].status,
    ).toBe('BLOCKED');
    s.mock.failInsights = false;
    expect((await runSettlement(deps(s.mock, new Date(t0.getTime() + 26 * H)), st.id)).status).toBe(
      'SETTLED',
    );
  });

  it('reconciliação manual não liquida campanhas não terminadas (pausada tem de ser cancelada)', async () => {
    const s = await published();
    await expect(reconcileCampaign(deps(s.mock), s.campaignId, s.user.id)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    expect(await prisma.campaignSettlement.count()).toBe(0);
  });

  it('política configurável: aplica-se a novas reservas; as já pagas mantêm a política contratada', async () => {
    await setPolicy({ rejectedBeforeDelivery: 'CHARGE_FEE' });
    const s1 = await submitted(); // contrata com taxa retida em rejeição
    await setPolicy({ rejectedBeforeDelivery: 'REFUND_FEE' }); // alteração posterior não é retroactiva
    await rejectCampaign(prisma, {
      campaignId: s1.campaignId,
      versionId: s1.versionId,
      adminId: s1.user.id,
      reason: 'Fora das regras',
    });
    const res1 = await reservationOf(s1.campaignId);
    const fee = Number(res1.feeMinor) + Number(res1.taxMinor);
    expect(await settlementOf(s1.campaignId)).toMatchObject({ treatment: 'CHARGE_FEE' });
    expect(await ledgerBalances(prisma, s1.org.id)).toEqual({ available: START - fee, reserved: 0 });

    const s2 = await submitted(); // contrata já com a nova política
    await rejectCampaign(prisma, {
      campaignId: s2.campaignId,
      versionId: s2.versionId,
      adminId: s2.user.id,
      reason: 'Fora das regras',
    });
    expect(await ledgerBalances(prisma, s2.org.id)).toEqual({ available: START, reserved: 0 });
    await assertLedgerHealthy(s1.org.id);
  });

  it('prazo de reporte configurável', async () => {
    await setPolicy({ settlementDelayHours: 48 });
    const s = await published();
    s.mock.status = 'REJECTED';
    s.mock.delivered = false;
    const t0 = new Date();
    await syncCampaign(deps(s.mock, t0), s.campaignId);
    const st = await settlementOf(s.campaignId);
    expect(st.settleAfter.getTime()).toBe(t0.getTime() + 48 * H);
    expect((await runSettlement(deps(s.mock, new Date(t0.getTime() + 25 * H)), st.id)).status).toBe(
      'WAITING',
    );
  });

  it('a devolução nunca excede o consumido (aplicação e base de dados)', async () => {
    const s = await published();
    const res = await reservationOf(s.campaignId);
    await expect(
      prisma.$transaction((tx) =>
        refundConsumed(tx, {
          reservationId: res.id,
          mediaMinor: 1,
          feeMinor: 0,
          taxMinor: 0,
          key: 'refund:test:media',
          description: 'teste',
        }),
      ),
    ).rejects.toMatchObject({ code: 'REFUND_EXCEEDED' });
    await expect(
      prisma.reservation.update({ where: { id: res.id }, data: { refundedMinor: res.consumedMinor + 1n } }),
    ).rejects.toThrow();
  });
});
