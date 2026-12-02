import { PrismaClient, assertTestDatabase } from '@pm2/database';
import { seedCore, seedDevFeeRule } from '@pm2/database/dist/seed';
import { loadConfig } from '@pm2/config';
import { kzToMinor, todayInLuanda, addDays, CampaignDraft } from '@pm2/contracts';
import { FakePaymentProvider, MemoryFakeChargeStore, MockMetaAdapter } from '@pm2/integrations';
import { createDraft, creditTopup, LocalStorage } from '@pm2/domain';

export const prisma = new PrismaClient();

const SEEDED = [
  '_prisma_migrations',
  'roles',
  'permissions',
  'role_permissions',
  'audience_templates',
  'audience_template_versions',
  'plans',
];
let seeded = false;

export async function resetDb() {
  assertTestDatabase(process.env.DATABASE_URL);
  const tables = await prisma.$queryRaw<
    { t: string }[]
  >`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`;
  // Uma única ligação: FOREIGN_KEY_CHECKS é por sessão.
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
      for (const { t } of tables)
        if (t !== '_prisma_migrations' && (!SEEDED.includes(t) || !seeded))
          await tx.$executeRawUnsafe(`TRUNCATE TABLE \`${t}\``);
      await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
    },
    { timeout: 60_000 },
  );
  if (!seeded) await seedCore(prisma);
  await prisma.platformSetting.upsert({
    where: { key: 'kill_switch' },
    update: { value: { GLOBAL: false, META: false, GOOGLE: false, TIKTOK: false, LINKEDIN: false } },
    create: {
      key: 'kill_switch',
      value: { GLOBAL: false, META: false, GOOGLE: false, TIKTOK: false, LINKEDIN: false },
    },
  });
  await seedDevFeeRule(prisma);
  seeded = true;
}

export const config = () => loadConfig(process.env);

export function fakeProvider() {
  return new FakePaymentProvider(new MemoryFakeChargeStore(), { appEnv: 'test' });
}

let seq = 0;
export async function makeOrg(opts: { balanceKz?: number; withAccount?: boolean } = {}) {
  seq++;
  const user = await prisma.user.create({
    data: {
      email: `u${seq}-${Date.now()}@test.local`,
      name: `User ${seq}`,
      passwordHash: 'x',
      emailVerifiedAt: new Date(),
    },
  });
  const org = await prisma.organization.create({ data: { name: `Org ${seq}` } });
  await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } });
  await prisma.wallet.create({ data: { organizationId: org.id } });
  await prisma.businessProfile.create({
    data: {
      organizationId: org.id,
      tradeName: `Org ${seq}`,
      businessTypeSlug: 'restaurante',
      province: 'Luanda',
      whatsappNumber: '+244923000000',
    },
  });
  if (opts.balanceKz) {
    const pi = await prisma.paymentIntent.create({
      data: {
        organizationId: org.id,
        purpose: 'TOPUP',
        amountMinor: BigInt(kzToMinor(opts.balanceKz)),
        method: 'GPO',
        provider: 'FAKE',
        environment: 'fake',
        status: 'SUCCEEDED',
        merchantTransactionId: `SEED${seq}${Date.now()}`.slice(0, 15),
        idempotencyKey: `seed-${seq}`,
        createdById: user.id,
      },
    });
    await prisma.$transaction((tx) =>
      creditTopup(tx, {
        organizationId: org.id,
        amountMinor: kzToMinor(opts.balanceKz!),
        paymentIntentId: pi.id,
      }),
    );
  }
  if (opts.withAccount !== false) {
    // A Meta não suporta contas em AOA: conta em USD + cotação AOA/USD registada (como em produção).
    const acc = await prisma.adAccount.upsert({
      where: { provider_externalId: { provider: 'META', externalId: 'act_mock_000001' } },
      update: {},
      create: {
        provider: 'META',
        externalId: 'act_mock_000001',
        name: 'Mock',
        currency: 'USD',
        status: '1',
        healthStatus: 'OK',
      },
    });
    await prisma.accountAssignment.create({
      data: {
        organizationId: org.id,
        adAccountId: acc.id,
        provider: 'META',
        activeKey: `${org.id}:META`,
        assignedById: user.id,
      },
    });
    if (!(await prisma.fxQuote.findFirst({ where: { currency: 'USD', validUntil: { gt: new Date() } } })))
      await prisma.fxQuote.create({
        data: {
          currency: 'USD',
          rateScaled: 950_000_000n,
          source: 'teste',
          validFrom: new Date(Date.now() - 60_000),
          validUntil: new Date(Date.now() + 86400_000),
        },
      });
  }
  const creative = await prisma.creative.create({
    data: {
      organizationId: org.id,
      type: 'IMAGE',
      name: 'img',
      storageDriver: 'local',
      storageKey: `org_${org.id}/00000000-0000-0000-0000-000000000000.jpg`,
      mime: 'image/jpeg',
      sizeBytes: 3n,
      sha256: '0'.repeat(64),
      uploadedById: user.id,
    },
  });
  return { user, org, creative };
}

export function validDraft(creativeId: string, over: Partial<CampaignDraft> = {}): CampaignDraft {
  const start = addDays(todayInLuanda(), 2);
  return {
    name: 'Promoção de fim de semana',
    provider: 'META',
    placements: ['FACEBOOK', 'INSTAGRAM'],
    objective: 'MESSAGES',
    format: 'IMAGE',
    creativeSource: 'NEW',
    creativeId,
    primaryText: 'Venha provar o nosso prato do dia!',
    headline: 'Prato do dia',
    callToAction: 'WHATSAPP_MESSAGE',
    destination: 'WHATSAPP',
    whatsappNumber: '+244923000000',
    startMode: 'AFTER_APPROVAL',
    startDate: start,
    endDate: addDays(start, 6),
    scheduleMode: 'AUTO',
    geoMode: 'PROVINCE',
    geoProvince: 'Luanda',
    dailyMinor: kzToMinor(1355),
    ...over,
  };
}

export async function draftCampaign(
  orgId: string,
  userId: string,
  creativeId: string,
  over: Partial<CampaignDraft> = {},
) {
  return createDraft(prisma, { organizationId: orgId, userId, draft: validDraft(creativeId, over) });
}

export const storage = () => new LocalStorage(process.env.STORAGE_LOCAL_PATH!);
export { MockMetaAdapter };
// Total com a regra ilustrativa (15%): 9.485 Kz + 1.422,75 Kz
export const TOTAL_7D = 948500 + 142275;
