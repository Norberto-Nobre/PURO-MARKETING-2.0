import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  adjust,
  consume,
  creditTopup,
  ledgerBalances,
  reconcileWallet,
  releaseRemaining,
  reserve,
  unbalancedEntries,
  DomainError,
} from '@pm2/domain';
import { makeOrg, prisma, resetDb } from './helpers';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function campaignStub(orgId: string, userId: string) {
  const c = await prisma.campaign.create({ data: { organizationId: orgId, name: 'x', createdById: userId } });
  const v = await prisma.campaignVersion.create({
    data: { campaignId: c.id, version: 1, data: {}, contentHash: 'h'.repeat(64), createdById: userId },
  });
  return { c, v };
}

describe('ledger de dupla entrada (MySQL)', () => {
  it('crédito, reserva, consumo e libertação mantêm saldos e equilíbrio', async () => {
    const { org, user } = await makeOrg({ balanceKz: 20000 });
    const { c, v } = await campaignStub(org.id, user.id);
    const { reservation } = await prisma.$transaction((tx) =>
      reserve(tx, {
        organizationId: org.id,
        campaignId: c.id,
        campaignVersionId: v.id,
        amountMinor: 1_000_000,
        mediaMinor: 900_000,
        feeMinor: 100_000,
        taxMinor: 0,
      }),
    );
    expect(await ledgerBalances(prisma, org.id)).toEqual({ available: 1_000_000, reserved: 1_000_000 });
    await prisma.$transaction((tx) =>
      consume(tx, {
        reservationId: reservation.id,
        mediaMinor: 400_000,
        feeMinor: 100_000,
        taxMinor: 0,
        key: 'k1',
        description: 't',
      }),
    );
    await prisma.$transaction((tx) =>
      consume(tx, {
        reservationId: reservation.id,
        mediaMinor: 400_000,
        feeMinor: 100_000,
        taxMinor: 0,
        key: 'k1',
        description: 't',
      }),
    ); // idempotente
    const rel = await prisma.$transaction((tx) =>
      releaseRemaining(tx, { reservationId: reservation.id, key: 'r1', reason: 'fim' }),
    );
    expect(rel.released).toBe(500_000);
    expect(await ledgerBalances(prisma, org.id)).toEqual({ available: 1_500_000, reserved: 0 });
    expect((await reconcileWallet(prisma, org.id)).drift).toBe(false);
    expect(await unbalancedEntries(prisma)).toEqual([]);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } });
    expect(r.status).toBe('PARTIALLY_RELEASED');
  });

  it('saldo insuficiente é recusado', async () => {
    const { org, user } = await makeOrg({ balanceKz: 100 });
    const { c, v } = await campaignStub(org.id, user.id);
    await expect(
      prisma.$transaction((tx) =>
        reserve(tx, {
          organizationId: org.id,
          campaignId: c.id,
          campaignVersionId: v.id,
          amountMinor: 20_000,
          mediaMinor: 20_000,
          feeMinor: 0,
          taxMinor: 0,
        }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
  });

  it('duas reservas concorrentes não permitem double spend', async () => {
    const { org, user } = await makeOrg({ balanceKz: 10000 }); // 1.000.000 cêntimos
    const a = await campaignStub(org.id, user.id);
    const b = await campaignStub(org.id, user.id);
    const res = await Promise.allSettled(
      [a, b].map((s) =>
        prisma.$transaction((tx) =>
          reserve(tx, {
            organizationId: org.id,
            campaignId: s.c.id,
            campaignVersionId: s.v.id,
            amountMinor: 700_000,
            mediaMinor: 700_000,
            feeMinor: 0,
            taxMinor: 0,
          }),
        ),
      ),
    );
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = res.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(DomainError);
    expect(await ledgerBalances(prisma, org.id)).toEqual({ available: 300_000, reserved: 700_000 });
    expect((await reconcileWallet(prisma, org.id)).drift).toBe(false);
  });

  it('crédito repetido do mesmo pagamento é idempotente', async () => {
    const { org, user } = await makeOrg();
    const pi = await prisma.paymentIntent.create({
      data: {
        organizationId: org.id,
        purpose: 'TOPUP',
        amountMinor: 50_000n,
        method: 'GPO',
        provider: 'FAKE',
        environment: 'fake',
        merchantTransactionId: 'IDEMP0000000001',
        idempotencyKey: 'x',
        createdById: user.id,
      },
    });
    await Promise.allSettled(
      [1, 2, 3].map(() =>
        prisma.$transaction((tx) =>
          creditTopup(tx, { organizationId: org.id, amountMinor: 50_000, paymentIntentId: pi.id }),
        ),
      ),
    );
    expect((await ledgerBalances(prisma, org.id)).available).toBe(50_000);
    expect((await reconcileWallet(prisma, org.id)).drift).toBe(false);
  });

  it('ajustes auditáveis não tornam o saldo negativo', async () => {
    const { org, user } = await makeOrg({ balanceKz: 10 });
    await prisma.$transaction((tx) =>
      adjust(tx, {
        organizationId: org.id,
        amountMinor: 500,
        reason: 'bónus',
        key: 'adj1',
        createdById: user.id,
      }),
    );
    await expect(
      prisma.$transaction((tx) =>
        adjust(tx, {
          organizationId: org.id,
          amountMinor: -10_000,
          reason: 'erro',
          key: 'adj2',
          createdById: user.id,
        }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    expect((await ledgerBalances(prisma, org.id)).available).toBe(1500);
  });

  it('ledger e auditoria são imutáveis na BD (triggers) e CHECK impede saldo negativo', async () => {
    const { org } = await makeOrg({ balanceKz: 10 });
    await expect(prisma.$executeRawUnsafe('UPDATE ledger_lines SET amount_minor = 1')).rejects.toThrow(
      /immutable/,
    );
    await expect(prisma.$executeRawUnsafe('DELETE FROM ledger_entries')).rejects.toThrow(/immutable/);
    await prisma.auditLog.create({ data: { actorType: 'SYSTEM', action: 't' } });
    await expect(prisma.$executeRawUnsafe('DELETE FROM audit_logs')).rejects.toThrow(/immutable/);
    await expect(
      prisma.wallet.update({ where: { organizationId: org.id }, data: { cachedAvailableMinor: -1n } }),
    ).rejects.toThrow();
  });

  it('deriva do cache é detectada (nunca corrigida silenciosamente)', async () => {
    const { org } = await makeOrg({ balanceKz: 10 });
    await prisma.wallet.update({ where: { organizationId: org.id }, data: { cachedAvailableMinor: 5n } });
    const r = await reconcileWallet(prisma, org.id);
    expect(r.drift).toBe(true);
    expect(r.ledger.available).toBe(1000);
  });
});
