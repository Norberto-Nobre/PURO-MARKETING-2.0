import { mkdirSync } from 'fs';
import { expect, test, type Page } from '@playwright/test';
import { createInternalUser, db, dismissTutorial, login, totp } from './helpers';

/**
 * Capturas da identidade visual para documentação/PR (docs/screenshots/design-homologacao/).
 * Só corre com CAPTURE_SCREENSHOTS=1, depois dos outros specs (usa a campanha criada em flow.spec.ts,
 * com métricas do adapter Meta MOCK). Apenas dados fictícios da BD de teste — nenhum dado pessoal real.
 */
const OUT = 'docs/screenshots/design-homologacao';
const SIZES = [
  { w: 1440, h: 900, tag: '1440x900' },
  { w: 1920, h: 1080, tag: '1920x1080' },
  { w: 390, h: 844, tag: '390x844' },
  { w: 360, h: 800, tag: '360x800' },
];

test.skip(!process.env.CAPTURE_SCREENSHOTS, 'Defina CAPTURE_SCREENSHOTS=1 para gerar as capturas');
test.describe.configure({ mode: 'serial' });

async function shoot(page: Page, name: string) {
  for (const s of SIZES) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/${name}-${s.tag}.png` });
  }
}

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));

test('autenticação', async ({ browser }) => {
  // Imagem estática (sem vídeo) para capturas determinísticas.
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  for (const [path, name] of [
    ['/entrar', 'login'],
    ['/registar', 'registo'],
  ] as const) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await shoot(page, name);
  }
  await ctx.close();
});

test('dashboard do cliente', async ({ page }) => {
  const client = await db.user.findFirst({
    where: {
      email: { startsWith: 'cliente.e2e.' },
      memberships: { some: { organization: { campaigns: { some: {} } } } },
    },
    orderBy: { createdAt: 'desc' },
  });
  test.skip(!client, 'Corra flow.spec.ts primeiro (cria a campanha de demonstração)');
  await dismissTutorial(client!.email);
  await login(page, client!.email);
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Desempenho Semanal' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await shoot(page, 'dashboard');
  await page.goto('/app/campanhas');
  await page.waitForLoadState('networkidle');
  await shoot(page, 'campanhas');
  await page.goto('/app/carteira');
  await page.waitForLoadState('networkidle');
  await shoot(page, 'carteira');
});

test('administração', async ({ page }) => {
  const email = `capturas.admin.${Date.now()}@teste.ao`;
  await createInternalUser(email, ['SUPER_ADMIN']);
  await login(page, email);
  await page.getByRole('button', { name: 'Configurar MFA' }).click();
  const secret = (await page.locator('code').innerText()).trim();
  await page.getByLabel('Código de 6 dígitos').fill(totp(secret));
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Indicadores executivos' })).toBeVisible();
  await shoot(page, 'admin-indicadores');
  await page.goto('/admin/campanhas');
  await page.waitForLoadState('networkidle');
  await shoot(page, 'admin-campanhas');
});
