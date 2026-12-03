import { expect, test } from '@playwright/test';
import {
  createInternalUser,
  db,
  dismissTutorial,
  expectNoHorizontalScroll,
  login,
  PASSWORD,
  png1080,
  totp,
} from './helpers';

const stamp = Date.now();
const clientEmail = `cliente.e2e.${stamp}@teste.ao`;
const adminEmail = `gestor.e2e.${stamp}@teste.ao`;
let campaignUrl = '';

test.describe.serial('fluxo completo PM2.0 (pagamentos FAKE, Meta MOCK)', () => {
  test('cliente regista-se, completa perfil, liga Meta (demo) e carrega criativo', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('dois passos');
    await page.getByRole('link', { name: 'Criar conta' }).first().click();
    await page.getByLabel('O seu nome').fill('Ana Teste');
    await page.getByLabel('Nome da empresa').fill('Pastelaria E2E');
    await page.getByLabel('E-mail').fill(clientEmail);
    await page.getByLabel('Palavra-passe').fill(PASSWORD);
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(page).toHaveURL(/\/app\/perfil/);
    await dismissTutorial(clientEmail);
    await expect(page.getByText('Confirme o seu e-mail')).toBeVisible();

    // confirmação de e-mail via caixa de saída de teste (nenhum e-mail real enviado)
    const mails = await (
      await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(clientEmail)}`)
    ).json();
    const token = /token=([\w-]+)/.exec(mails[0].text)![1];
    await page.goto(`/verificar-email?token=${token}`);
    await expect(page.getByText('E-mail confirmado')).toBeVisible();

    await page.goto('/app/perfil');
    await page.getByLabel('Pesquisar tipo de negócio').fill('pastel');
    await page.locator('#businessTypeSlug').selectOption('pastelaria');
    await page.getByLabel('Município').fill('Talatona');
    await page.getByLabel('WhatsApp Business').fill('923 000 000');
    await page.getByRole('button', { name: 'Guardar perfil' }).click();
    await expect(page.getByText('Perfil guardado.')).toBeVisible();

    await page.goto('/app/contas');
    await page.getByRole('button', { name: 'Ligar' }).first().click();
    await expect(page.getByText('Página DEMO')).toBeVisible();

    await page.goto('/app/criativos');
    await page
      .getByLabel('Carregar criativo')
      .setInputFiles({ name: 'bolo.png', mimeType: 'image/png', buffer: png1080() });
    await expect(page.getByText('Criativo carregado.')).toBeVisible();
    // ficheiro não-media é recusado
    await page.getByLabel('Carregar criativo').setInputFiles({
      name: 'x.png',
      mimeType: 'image/png',
      buffer: Buffer.from('não é imagem nenhuma, só texto'.padEnd(40)),
    });
    await expect(page.getByText(/Formato não suportado/)).toBeVisible();
  });

  test('cria campanha em exactamente dois passos e paga (FAKE)', async ({ page }) => {
    await login(page, clientEmail);
    await expect(page).toHaveURL(/\/app/);
    await page.getByRole('link', { name: 'Criar campanha' }).first().click();
    // Ecrã preparatório (não é um terceiro passo): plataforma + identidade comercial autorizada
    await expect(page.getByRole('heading', { name: 'Antes de começar' })).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Meta/ })).toBeChecked();
    await page.getByRole('radio', { name: 'Página DEMO' }).check();
    await page.getByRole('button', { name: 'Começar' }).click();
    await expect(page.getByText('Passo 1 — O teu anúncio')).toBeVisible();
    // Exactamente dois passos e nenhuma segmentação manual
    await expect(page.getByRole('list', { name: 'Passos' }).getByText(/^Passo \d/)).toHaveCount(2);
    await expect(page.getByText('Onde aparecer')).toHaveCount(0);
    await expect(page.getByText('Onde divulgar')).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Província' })).toHaveCount(0);
    await expect(page.getByTestId('auto-audience')).toContainText('Angola (todo o país)');
    await expect(page.getByText('Recomendado', { exact: true })).toBeVisible();
    await page.getByLabel('Nome da campanha').fill('Bolos de aniversário E2E');
    await page.getByRole('button', { name: 'bolo.png' }).click();
    await page.getByLabel('Texto do anúncio').fill('Encomende já o seu bolo de aniversário!');
    await page.getByLabel('Título').fill('Bolos por encomenda');
    await expect(page.getByText('Rascunho guardado')).toBeVisible();
    await page.getByRole('button', { name: 'Continuar para investimento' }).click();

    await expect(page.getByText('Passo 2 — Investimento', { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Província' })).toHaveCount(0);
    await page.getByRole('button', { name: '7 dias' }).click();
    await page.getByLabel('Valor diário (Kz)').fill('1355');
    await expect(page.getByText('7 dia(s) ×')).toContainText('9.485 Kz');
    await expect(page.getByTestId('quote-total')).toHaveText('10.907,75 Kz');
    await page.getByLabel('Pagar valor em falta com').selectOption('GPO');
    await page.getByLabel('Telemóvel do pagador').fill('923000000');
    await page.getByRole('checkbox', { name: /Confirmo o resumo/ }).check();
    await page.getByRole('button', { name: 'Pagar e enviar campanha' }).click();
    await expect(page.getByRole('heading', { name: 'Pagamento pendente' })).toBeVisible();
    await expect(page.getByText(/sem dinheiro real/)).toBeVisible();

    // O pagador confirma (simulação FAKE) → webhook → verificação servidor-servidor
    const campaign = await db.campaign.findFirstOrThrow({ where: { name: 'Bolos de aniversário E2E' } });
    expect(campaign.status).toBe('AGUARDANDO_PAGAMENTO');
    const intent = await db.paymentIntent.findFirstOrThrow({ where: { campaignId: campaign.id } });
    await page.request.post(`/api/dev/fake-payments/${intent.id}/SUCCEEDED`, {
      headers: { 'x-csrf-token': 'n/a' },
    });
    await page.request.post('/api/webhooks/appypay', {
      data: {
        id: intent.providerChargeId,
        merchantTransactionId: intent.merchantTransactionId,
        responseStatus: { status: 'Success' },
      },
    });
    await page.getByRole('button', { name: 'Verificar pagamento' }).click();
    await page.getByRole('button', { name: 'Ver campanha' }).click();
    await page.waitForURL(/\/app\/campanhas\/[^/]+$/);
    await expect(page.getByText('A aguardar aprovação da Puro Marketing').first()).toBeVisible();
    campaignUrl = page.url();
    expect(await db.publicationJob.count({ where: { campaignId: campaign.id } })).toBe(0);
  });

  test('admin activa MFA, mapeia conta e aprova; worker publica em modo mock', async ({ page }) => {
    await createInternalUser(adminEmail, ['SUPER_ADMIN']);
    await login(page, adminEmail);
    await expect(page).toHaveURL(/\/admin/);
    await page.getByRole('button', { name: 'Configurar MFA' }).click();
    const secret = (await page.locator('code').innerText()).trim();
    await page.getByLabel('Código de 6 dígitos').fill(totp(secret));
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByRole('heading', { name: 'Indicadores executivos' })).toBeVisible();

    await page.getByRole('link', { name: 'Contas publicitárias' }).click();
    await page.getByRole('button', { name: 'Importar contas Meta' }).click();
    await expect(page.getByText('Conta MOCK (sem veiculação)')).toBeVisible();
    await page.getByRole('button', { name: 'Mapear' }).click();
    await page.getByLabel('Anunciante (organização)').selectOption({ label: 'Pastelaria E2E' });
    await page.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText('Mapeamento guardado.')).toBeVisible();

    // A conta Meta está em USD (AOA não é suportado pela Meta): cotação auditada obrigatória antes de publicar.
    await page.getByRole('link', { name: 'Financeiro' }).click();
    await page.getByLabel('Taxa', { exact: true }).fill('950.000000');
    await page.getByLabel('Fonte').fill('BNA — taxa de referência (teste)');
    await page.getByRole('button', { name: 'Registar cotação' }).click();
    await expect(page.getByText('Cotação registada.')).toBeVisible();

    await page.getByRole('link', { name: 'Fila de campanhas' }).click();
    await page.getByRole('link', { name: 'Avaliar' }).first().click();
    await expect(page.getByText('Reserva confirmada cobre o total')).toBeVisible();
    await page.getByRole('button', { name: 'Aprovar' }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText('Decisão registada.')).toBeVisible();

    // O worker (processo separado) consome a outbox e publica via adapter mock.
    const campaign = await db.campaign.findFirstOrThrow({ where: { name: 'Bolos de aniversário E2E' } });
    await expect
      .poll(async () => (await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status, {
        timeout: 45_000,
        intervals: [1000],
      })
      .toBe('EM_ANALISE_EXTERNA');
    const objs = await db.externalCampaignObject.findMany({ where: { campaignId: campaign.id } });
    expect(objs.every((o) => o.isMock && o.configuredStatus === 'PAUSED')).toBe(true);
  });

  test('cliente vê estado externo e cronologia', async ({ page }) => {
    await login(page, clientEmail);
    await page.goto(campaignUrl);
    await expect(page.getByText('Em análise pela plataforma').first()).toBeVisible();
    await expect(page.getByText('Modo mock — sem anúncio real')).toBeVisible();
    await page.goto('/app/carteira');
    await expect(page.getByRole('heading', { name: 'Recibos' })).toBeVisible();
    await expect(page.getByText(/PM2-R-/)).toBeVisible();
  });

  test('responsivo: 360, 390, 768 e 1440 sem scroll horizontal; menu móvel funciona', async ({ page }) => {
    await login(page, clientEmail);
    await expect(page).toHaveURL(/\/app/);
    for (const [w, h] of [
      [360, 780],
      [390, 844],
      [768, 1024],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      for (const path of ['/app', '/app/campanhas/nova', '/app/carteira', '/app/campanhas']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await expectNoHorizontalScroll(page);
      }
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `test-results/screens/dashboard-${w}.png`, fullPage: true });
      await page.goto('/app/campanhas/nova');
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `test-results/screens/wizard-${w}.png`, fullPage: true });
      if (w < 1024) {
        await page.getByRole('button', { name: 'Abrir menu' }).click();
        await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
        await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Carteira' }).click();
        await expect(page).toHaveURL(/\/app\/carteira/);
      }
    }
  });

  test('todas as páginas do menu carregam sem erros nem links mortos', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await login(page, clientEmail);
    await expect(page).toHaveURL(/\/app/);
    await page.locator('aside nav a').first().waitFor();
    const links = await page
      .locator('aside nav a')
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href')!));
    expect(links.length).toBeGreaterThanOrEqual(14);
    for (const href of links) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBeLessThan(400);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('h1').first()).toBeVisible();
    }
    // acessibilidade básica: todos os botões têm nome acessível
    const unnamed = await page
      .locator('button')
      .evaluateAll(
        (bs) =>
          bs.filter(
            (b) => !(b.textContent?.trim() || b.getAttribute('aria-label') || b.getAttribute('title')),
          ).length,
      );
    expect(unnamed).toBe(0);
    expect(errors).toEqual([]);
  });

  test('isolamento: outro cliente não vê a campanha', async ({ browser }) => {
    const ctx = await browser.newContext();
    const p2 = await ctx.newPage();
    const email2 = `outro.${stamp}@teste.ao`;
    await p2.goto('/registar');
    await p2.getByLabel('O seu nome').fill('Outro Cliente');
    await p2.getByLabel('Nome da empresa').fill('Outra Lda');
    await p2.getByLabel('E-mail').fill(email2);
    await p2.getByLabel('Palavra-passe').fill(PASSWORD);
    await p2.getByRole('checkbox').check();
    await p2.getByRole('button', { name: 'Criar conta' }).click();
    await expect(p2).toHaveURL(/\/app\/perfil/);
    await p2.goto(campaignUrl);
    await expect(p2.getByText('Não foi possível carregar')).toBeVisible();
    await expect(p2.getByText('Campanha não encontrada')).toBeVisible();
    await ctx.close();
  });
});
