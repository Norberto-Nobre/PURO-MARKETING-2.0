import { Page, expect } from '@playwright/test';
import { PrismaClient } from '../../packages/database/dist';
import { totp } from '../../packages/domain/dist/totp';
import argon2 from 'argon2';

export const db = new PrismaClient({
  datasources: {
    db: { url: process.env.E2E_DATABASE_URL ?? 'mysql://pm2:pm2_local_dev@127.0.0.1:3306/pm2_e2e_test' },
  },
});
export { totp };

export const PASSWORD = 'SenhaForte123';

export async function createInternalUser(email: string, roles: string[]) {
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const u = await db.user.upsert({
    where: { email },
    update: {},
    create: { email, name: 'Gestor E2E', passwordHash, emailVerifiedAt: new Date() },
  });
  for (const key of roles) {
    const r = await db.role.findUniqueOrThrow({ where: { key } });
    await db.userRole.upsert({
      where: { userId_roleId: { userId: u.id, roleId: r.id } },
      update: {},
      create: { userId: u.id, roleId: r.id },
    });
  }
  return u;
}

/**
 * Marca o tutorial de primeira utilização como dispensado (via BD de teste) para os fluxos que não o testam.
 * O próprio tutorial é coberto por um teste dedicado em personas.spec.ts.
 */
export async function dismissTutorial(email: string) {
  const u = await db.user.findUnique({ where: { email }, include: { memberships: true } });
  for (const m of u?.memberships ?? [])
    await db.onboardingProgress.upsert({
      where: { userId_organizationId: { userId: u!.id, organizationId: m.organizationId } },
      update: { dismissedAt: new Date() },
      create: {
        userId: u!.id,
        organizationId: m.organizationId,
        completedSteps: [],
        dismissedAt: new Date(),
      },
    });
}

export async function login(page: Page, email: string, password = PASSWORD) {
  await dismissTutorial(email);
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Palavra-passe', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar no Painel' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 15_000 });
}

/** Garante que não há scroll horizontal (layout responsivo). */
export async function expectNoHorizontalScroll(page: Page) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const culprits: string[] = [];
    document.querySelectorAll('body *').forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.right > vw + 1 && !el.closest('.overflow-x-auto'))
        culprits.push(
          `${el.tagName.toLowerCase()}.${(el.className || '').toString().slice(0, 60)} (${Math.round(b.right)})`,
        );
    });
    return { overflow: document.documentElement.scrollWidth - vw, culprits: culprits.slice(0, 5) };
  });
  expect(r.overflow, `scroll horizontal em ${page.url()}: ${r.culprits.join(' | ')}`).toBeLessThanOrEqual(1);
}

/** PNG real e válido 1080×1080 (gradiente índigo), gerado em memória. */
export function png1080(): Buffer {
  const { deflateSync, crc32 } = require('zlib') as typeof import('zlib');
  const W = 1080;
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) {
    const o = y * (W * 3 + 1);
    for (let x = 0; x < W; x++) {
      raw[o + 1 + x * 3] = 49 + Math.floor((x / W) * 60);
      raw[o + 2 + x * 3] = 46 + Math.floor((y / W) * 80);
      raw[o + 3 + x * 3] = 129 + Math.floor((x / W) * 100);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(W, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Preenche e submete o formulário de registo (conta Empresa). Não usa dados pessoais reais. */
export async function fillRegistration(
  page: Page,
  v: {
    firstName: string;
    lastName: string;
    company: string;
    email: string;
    phone?: string;
    password?: string;
  },
) {
  await page.getByRole('radio', { name: 'Empresa' }).click();
  await page.getByLabel('Nome da empresa').fill(v.company);
  await page.getByLabel('Primeiro nome').fill(v.firstName);
  await page.getByLabel('Último nome').fill(v.lastName);
  await page.getByLabel('E-mail').fill(v.email);
  await page.getByLabel('Telemóvel (WhatsApp)').fill(v.phone ?? '923 000 000');
  await page.getByLabel('Palavra-passe', { exact: true }).fill(v.password ?? PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Começar agora gratuitamente' }).click();
}
