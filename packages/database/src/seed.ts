/**
 * Seed idempotente: papéis, permissões, catálogo de públicos (versionado), planos ilustrativos e definições.
 * Dados de demonstração só com SEED_DEMO=true e APP_ENV em development/test/demo.
 */
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import {
  BUSINESS_CATALOG,
  InternalRoleLabels,
  InternalRoles,
  Permissions,
  RolePermissions,
} from '@pm2/contracts';
import { createHash } from 'crypto';

export async function seedCore(prisma: PrismaClient): Promise<{ templates: number; roles: number }> {
  for (const key of Permissions) {
    await prisma.permission.upsert({ where: { key }, update: {}, create: { key } });
  }
  const perms = await prisma.permission.findMany();
  const permId = new Map(perms.map((p) => [p.key, p.id]));
  for (const key of InternalRoles) {
    const role = await prisma.role.upsert({
      where: { key },
      update: { name: InternalRoleLabels[key] },
      create: { key, name: InternalRoleLabels[key] },
    });
    const wanted = RolePermissions[key].map((p) => permId.get(p)!);
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: wanted } } });
    for (const permissionId of wanted) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  for (const t of BUSINESS_CATALOG) {
    const data = {
      slug: t.slug,
      name: t.name,
      category: t.category,
      aliases: t.aliases,
      objectives: t.objectives,
      recommendedObjective: t.recommendedObjective,
      intent: t.intent,
      geoMode: t.geo.mode,
      geoRadiusKm: t.geo.radiusKm ?? null,
      formats: t.formats,
      regulated: t.regulated,
      recommendations: t.recommendations,
      providerRules: {
        META: {
          targetingStrategy: 'BROAD_GEO',
          note: 'Segmentação ampla por localização e idade adulta; interesses só após validação via Targeting Search API.',
        },
      },
    };
    const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const existing = await prisma.audienceTemplate.findUnique({
      where: { slug: t.slug },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!existing) {
      const tpl = await prisma.audienceTemplate.create({
        data: { slug: t.slug, name: t.name, category: t.category, status: 'PUBLISHED' },
      });
      const v = await prisma.audienceTemplateVersion.create({
        data: { templateId: tpl.id, version: 1, data: { ...data, seedHash: hash }, publishedAt: new Date() },
      });
      await prisma.audienceTemplate.update({ where: { id: tpl.id }, data: { currentVersionId: v.id } });
    }
    // Templates existentes não são sobrescritos: edições do admin prevalecem sobre o seed.
  }

  // Plano ilustrativo só fora de produção (nunca apresentar preços/planos fictícios como reais).
  const env = process.env.APP_ENV ?? 'development';
  if (['development', 'test', 'demo'].includes(env) && process.env.NODE_ENV !== 'production')
    await prisma.plan.upsert({
      where: { key: 'essencial' },
      update: {},
      create: {
        key: 'essencial',
        name: 'Essencial (ilustrativo)',
        priceMinor: null,
        aiCredits: 0,
        illustrative: true,
      },
    });

  await prisma.platformSetting.upsert({
    where: { key: 'kill_switch' },
    update: {},
    create: {
      key: 'kill_switch',
      value: { GLOBAL: false, META: false, GOOGLE: false, TIKTOK: false, LINKEDIN: false },
    },
  });

  return { templates: await prisma.audienceTemplate.count(), roles: await prisma.role.count() };
}

export async function seedDevFeeRule(prisma: PrismaClient): Promise<void> {
  const exists = await prisma.feeRule.findFirst();
  if (exists) return;
  await prisma.feeRule.create({
    data: {
      name: 'Regra ilustrativa de desenvolvimento (NÃO COMERCIAL)',
      version: 1,
      active: true,
      feeBps: 1500,
      fixedFeeMinor: 0n,
      taxBps: 0,
      taxBase: 'FEE',
      minDailyMinor: 1000_00n,
      maxDailyMinor: 5_000_000_00n,
      maxDays: 90,
      illustrative: true,
    },
  });
}

export async function seedDemo(prisma: PrismaClient): Promise<void> {
  const env = process.env.APP_ENV ?? 'development';
  if (!['development', 'test', 'demo'].includes(env) || process.env.NODE_ENV === 'production') {
    throw new Error('Seed de demonstração recusado fora de development/test/demo');
  }
  const pwd = process.env.DEMO_PASSWORD;
  if (!pwd || pwd.length < 10) throw new Error('Defina DEMO_PASSWORD (>=10 caracteres) para o seed demo');
  const hash = await argon2.hash(pwd, { type: argon2.argon2id });

  const admin = await prisma.user.upsert({
    where: { email: 'admin.demo@pm2.local' },
    update: {},
    create: {
      email: 'admin.demo@pm2.local',
      name: 'Admin Demo',
      passwordHash: hash,
      emailVerifiedAt: new Date(),
    },
  });
  const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: superRole.id } },
    update: {},
    create: { userId: admin.id, roleId: superRole.id },
  });

  const client = await prisma.user.upsert({
    where: { email: 'cliente.demo@pm2.local' },
    update: {},
    create: {
      email: 'cliente.demo@pm2.local',
      name: 'Cliente Demo',
      passwordHash: hash,
      emailVerifiedAt: new Date(),
    },
  });
  const existing = await prisma.membership.findFirst({ where: { userId: client.id } });
  if (!existing) {
    const org = await prisma.organization.create({ data: { name: 'Restaurante Demo (DEMO)' } });
    await prisma.membership.create({ data: { userId: client.id, organizationId: org.id, role: 'OWNER' } });
    await prisma.wallet.create({ data: { organizationId: org.id } });
    await prisma.businessProfile.create({
      data: {
        organizationId: org.id,
        tradeName: 'Restaurante Demo (DEMO)',
        businessTypeSlug: 'restaurante',
        province: 'Luanda',
        municipality: 'Talatona',
        whatsappNumber: '+244 900 000 000',
      },
    });
  }
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const r = await seedCore(prisma);
    const env = process.env.APP_ENV ?? 'development';
    if (['development', 'test', 'demo'].includes(env) && process.env.NODE_ENV !== 'production') {
      await seedDevFeeRule(prisma);
    }
    if (process.env.SEED_DEMO === 'true') await seedDemo(prisma);
    console.log(`Seed concluído: ${r.roles} papéis, ${r.templates} templates de público.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
