import { expect, test } from '@playwright/test';
import { db, dismissTutorial, expectNoHorizontalScroll, fillRegistration, PASSWORD } from './helpers';

/**
 * Identidade visual restaurada: rotas, textos institucionais exactos, vídeo de fundo com alternativas,
 * registo Individual/Empresa com telemóvel +244 e "Manter sessão iniciada". Sem dados pessoais reais.
 */
const stamp = Date.now();

test.describe('identidade visual e autenticação', () => {
  test('/login e /register redireccionam para /entrar e /registar', async ({ page }) => {
    await page.goto('/login');
    await expect(page).toHaveURL(/\/entrar$/);
    await page.goto('/register');
    await expect(page).toHaveURL(/\/registar$/);
  });

  test('login: textos, campos, vídeo de fundo e logótipo branco', async ({ page }) => {
    await page.goto('/entrar');
    await expect(page.getByText('Bem-vindo de volta ao seu centro de comando.')).toBeVisible();
    await expect(page.getByText('Aceda às suas campanhas, métricas e mensagens num só lugar.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Iniciar Sessão' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Criar conta nova' })).toHaveAttribute('href', '/registar');
    await expect(page.getByRole('link', { name: 'Esqueceu-se?' })).toBeVisible();
    await expect(page.getByLabel('Manter sessão iniciada')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Entrar no Painel' })).toBeVisible();
    // Login social não configurado: botões desactivados e motivo explícito (sem botões falsos).
    await expect(page.getByRole('button', { name: /Google/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Facebook/ })).toBeDisabled();
    await expect(page.getByText(/não está configurada nesta instalação/)).toBeVisible();
    // Mostrar/ocultar palavra-passe
    const pw = page.getByLabel('Palavra-passe', { exact: true });
    await pw.fill('abc');
    await expect(pw).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Mostrar palavra-passe' }).click();
    await expect(pw).toHaveAttribute('type', 'text');
    // Vídeo: autoplay, sem som, em loop, inline; logótipo branco sobre o vídeo
    const video = page.getByTestId('auth-video');
    await expect(video).toBeAttached();
    expect(
      await video.evaluate((v: HTMLVideoElement) => [v.muted, v.loop, v.autoplay, v.playsInline]),
    ).toEqual([true, true, true, true]);
    await expect(page.locator('img[src="/brand/logo-white.webp"]').first()).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('prefers-reduced-motion: sem vídeo, apenas a imagem estática', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('/entrar');
    await expect(page.getByTestId('auth-overlay')).toHaveAttribute('data-mode', 'poster');
    await expect(page.getByTestId('auth-video')).toHaveCount(0);
    await ctx.close();
  });

  test('móvel 360px: scroll vertical, sem scroll horizontal', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await ctx.newPage();
    for (const path of ['/entrar', '/registar']) {
      await page.goto(path);
      await expectNoHorizontalScroll(page);
    }
    await ctx.close();
  });

  test('registo: textos exactos, Individual por defeito e telemóvel normalizado para +244', async ({
    page,
  }) => {
    await page.goto('/registar');
    await expect(page.getByText('Potencialize o seu marketing com IA.')).toBeVisible();
    await expect(
      page.getByText('A plataforma líder em gestão de anúncios e automação para o mercado angolano.'),
    ).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Individual' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByLabel('Nome da empresa')).toHaveCount(0);
    // Validações no cliente
    await page.getByRole('button', { name: 'Começar agora gratuitamente' }).click();
    await expect(page.getByText('Indique o primeiro nome')).toBeVisible();
    await expect(page.getByText(/aceitar os Termos de Serviço/)).toBeVisible();

    const email = `identidade.${stamp}@teste.ao`;
    await fillRegistration(page, {
      firstName: 'Teste',
      lastName: 'Identidade',
      company: 'Empresa Identidade E2E',
      email,
      phone: '+244 923 000 000',
    });
    await expect(page).toHaveURL(/\/app\/perfil/);
    const u = await db.user.findUniqueOrThrow({
      where: { email },
      include: { memberships: { include: { organization: true } } },
    });
    expect(u.phone).toBe('+244923000000');
    expect(u.name).toBe('Teste Identidade');
    expect(u.memberships[0]?.organization.accountType).toBe('COMPANY');
    expect(u.memberships[0]?.organization.name).toBe('Empresa Identidade E2E');
  });

  test('"Manter sessão iniciada" desligado: cookie de sessão do navegador (sem expiração)', async ({
    browser,
  }) => {
    const email = `sessao.${stamp}@teste.ao`;
    const setup = await browser.newContext();
    const sp = await setup.newPage();
    await sp.goto('/registar');
    await fillRegistration(sp, { firstName: 'Teste', lastName: 'Sessao', company: 'Sessao Lda', email });
    await expect(sp).toHaveURL(/\/app\/perfil/);
    await setup.close();

    for (const remember of [false, true]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto('/entrar');
      await page.getByLabel('E-mail').fill(email);
      await page.getByLabel('Palavra-passe', { exact: true }).fill(PASSWORD);
      if (remember) await page.getByLabel('Manter sessão iniciada').check();
      await page.getByRole('button', { name: 'Entrar no Painel' }).click();
      await page.waitForURL((u) => !u.pathname.startsWith('/entrar'));
      const cookies = await ctx.cookies();
      const session = cookies.find((c) => c.name === 'pm2_session');
      expect(session, 'cookie pm2_session').toBeTruthy();
      if (remember) expect(session!.expires).toBeGreaterThan(Date.now() / 1000 + 7 * 86400);
      else expect(session!.expires).toBe(-1);
      await ctx.close();
    }
  });
  test('painel do cliente sem scroll horizontal em 360–1920 px', async ({ browser }) => {
    const email = `responsivo.${stamp}@teste.ao`;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto('/registar');
    await fillRegistration(page, {
      firstName: 'Teste',
      lastName: 'Responsivo',
      company: 'Responsivo Lda',
      email,
    });
    await expect(page).toHaveURL(/\/app\/perfil/);
    await dismissTutorial(email);
    for (const width of [360, 390, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ['/app', '/app/campanhas', '/app/carteira', '/app/empresas']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await expectNoHorizontalScroll(page);
      }
      // Sidebar fixa a partir de 1024 px; abaixo, botão de menu
      await page.goto('/app');
      if (width >= 1024) await expect(page.getByRole('button', { name: 'Abrir menu' })).toBeHidden();
      else await expect(page.getByRole('button', { name: 'Abrir menu' })).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'Desempenho Semanal' })).toBeVisible();
    await expect(page.getByText('Gerador de Criativos IA')).toBeVisible();
    await ctx.close();
  });
});
