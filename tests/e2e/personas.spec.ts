import { Page, expect, test } from '@playwright/test';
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

/**
 * Auditoria funcional por perfil (pagamentos FAKE, Meta MOCK; nada real):
 * cliente novo, cliente com saldo, cliente sem saldo (ver flow.spec), gestor de tráfego, financeiro,
 * super administrador e utilizador sem permissões.
 */
const stamp = Date.now();

async function registerClient(
  page: Page,
  name: string,
  company: string,
  email: string,
  opts: { keepTutorial?: boolean } = {},
) {
  await page.goto('/registar');
  await page.getByLabel('O seu nome').fill(name);
  await page.getByLabel('Nome da empresa').fill(company);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Palavra-passe').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page).toHaveURL(/\/app\/perfil/);
  await db.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  if (!opts.keepTutorial) await dismissTutorial(email);
}

async function adminLogin(page: Page, email: string, roles: string[]) {
  await createInternalUser(email, roles);
  await login(page, email);
  await page.getByRole('button', { name: 'Configurar MFA' }).click();
  const secret = (await page.locator('code').innerText()).trim();
  await page.getByLabel('Código de 6 dígitos').fill(totp(secret));
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Indicadores executivos' })).toBeVisible();
}

async function payFake(page: Page, orgName: string) {
  const org = await db.organization.findFirstOrThrow({ where: { name: orgName } });
  const intent = await db.paymentIntent.findFirstOrThrow({
    where: { organizationId: org.id },
    orderBy: { createdAt: 'desc' },
  });
  await page.request.post(`/api/dev/fake-payments/${intent.id}/SUCCEEDED`);
  await page.request.post('/api/webhooks/appypay', {
    data: {
      id: intent.providerChargeId,
      merchantTransactionId: intent.merchantTransactionId,
      responseStatus: { successful: true, status: 'Success', code: 100 },
    },
  });
  return intent;
}

async function profileAndCreative(page: Page) {
  await page.goto('/app/perfil');
  await page.locator('#businessTypeSlug').selectOption('barbearia');
  await page.getByLabel('WhatsApp Business').fill('923 111 222');
  await page.getByRole('button', { name: 'Guardar perfil' }).click();
  await expect(page.getByText('Perfil guardado.')).toBeVisible();
  await page.goto('/app/contas');
  await page.getByRole('button', { name: 'Ligar' }).first().click();
  await expect(page.getByText('Página DEMO')).toBeVisible();
  await page.goto('/app/criativos');
  await page
    .getByLabel('Carregar criativo')
    .setInputFiles({ name: 'corte.png', mimeType: 'image/png', buffer: png1080() });
  await expect(page.getByText('Criativo carregado.')).toBeVisible();
}

test.describe.serial('auditoria funcional por perfil', () => {
  const rich = { email: `rico.${stamp}@teste.ao`, company: 'Barbearia Saldo E2E' };

  test('1. cliente novo: orientado para o perfil; assistente bloqueado sem perfil; menus sem erros', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await registerClient(page, 'Novo Cliente', 'Novo Negócio E2E', `novo.${stamp}@teste.ao`);
    await page.goto('/app');
    await expect(page.getByText('Complete o perfil do negócio')).toBeVisible();
    await page.goto('/app/campanhas/nova');
    await expect(page.getByText('Complete o perfil do negócio')).toBeVisible();
    await page.goto('/app/carteira');
    await expect(page.getByRole('paragraph').filter({ hasText: /^Disponível$/ })).toBeVisible();
    await expect(page.getByText('0 Kz').first()).toBeVisible();
    await page.goto('/app/criativos-ia');
    await expect(page.getByText('Ainda não disponível', { exact: true })).toBeVisible();
    await page.goto('/app/leads');
    await expect(page.getByText('Ainda não activo', { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('2. cliente com saldo: carrega saldo (GPO FAKE), paga a campanha só com saldo, sem nova cobrança', async ({
    page,
  }) => {
    await registerClient(page, 'Cliente Rico', rich.company, rich.email);
    await profileAndCreative(page);
    // carregamento
    await page.goto('/app/carteira');
    await page.getByRole('button', { name: 'Carregar saldo' }).click();
    await page.getByLabel('Montante (Kz)').fill('50000');
    await page.getByLabel('Método').selectOption('GPO');
    await page.getByLabel('Telemóvel').fill('923111222');
    await page.getByRole('button', { name: 'Gerar pagamento' }).click();
    await expect(page.getByText('Pagamento criado')).toBeVisible();
    await payFake(page, rich.company);
    await page.getByRole('button', { name: 'Verificar pagamento' }).click();
    await page.getByRole('button', { name: 'Fechar' }).last().click();
    await page.reload();
    await expect(page.getByText('50.000 Kz').first()).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Carregamento' })).toBeVisible();
    // campanha paga com saldo
    await page.goto('/app/campanhas/nova');
    // Ecrã preparatório: plataforma e Página (pré-seleccionada quando só há uma)
    await expect(page.getByRole('heading', { name: 'Antes de começar' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Página DEMO' })).toBeChecked();
    await page.getByRole('button', { name: 'Começar' }).click();
    await page.getByLabel('Nome da campanha').fill('Corte com saldo');
    await page.getByRole('button', { name: 'corte.png' }).click();
    await page.getByLabel('Texto do anúncio').fill('Marque já o seu corte!');
    await page.getByRole('button', { name: 'Continuar para investimento' }).click();
    await page.getByRole('button', { name: '3 dias' }).click();
    await page.getByLabel('Valor diário (Kz)').fill('2000');
    await expect(page.getByTestId('quote-total')).toHaveText('6.900 Kz'); // 2.000 × 3 + taxa ilustrativa 15%
    await expect(page.getByTestId('quote-total')).toHaveAttribute('data-fresh', 'true');
    await expect(page.getByLabel('Pagar valor em falta com')).toHaveCount(0); // saldo suficiente
    await page.getByRole('checkbox', { name: /Confirmo o resumo/ }).check();
    await page.getByRole('button', { name: 'Pagar e enviar campanha' }).click();
    await expect(page.getByRole('heading', { name: 'Campanha enviada' })).toBeVisible();
    const org = await db.organization.findFirstOrThrow({ where: { name: rich.company } });
    expect(await db.paymentIntent.count({ where: { organizationId: org.id, purpose: 'CAMPAIGN' } })).toBe(0);
    await page.getByRole('button', { name: 'Ver campanha' }).click();
    await page.waitForURL(/\/app\/campanhas\/[^/]+$/);
    await expect(page.getByText('A aguardar aprovação da Puro Marketing').first()).toBeVisible();
    await page.goto('/app/notificacoes');
    await expect(page.getByText('Pagamento confirmado', { exact: true })).toBeVisible();
    await expect(page.getByText('Campanha enviada', { exact: true })).toBeVisible();
  });

  test('3. gestor de tráfego: pede alterações (motivo visível); não acede ao financeiro nem a utilizadores', async ({
    page,
  }) => {
    await adminLogin(page, `trafego.${stamp}@teste.ao`, ['TRAFFIC_MANAGER']);
    await page.goto('/admin/financeiro');
    await expect(page.getByText('Sem permissões')).toBeVisible();
    await page.goto('/admin/utilizadores');
    await expect(page.getByText('Sem permissões')).toBeVisible();
    await page.goto('/admin/campanhas');
    await page
      .getByRole('row', { name: /Corte com saldo/ })
      .getByRole('link', { name: 'Avaliar' })
      .click();
    await expect(page.getByRole('button', { name: 'Aprovar' })).toBeVisible();
    await page.getByRole('button', { name: 'Pedir alterações' }).click();
    await page.getByLabel('Motivo (visível ao cliente)').fill('O texto deve indicar o preço do corte.');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText('Decisão registada.')).toBeVisible();
  });

  test('4. cliente corrige e reenvia; a reserva antiga é libertada e a nova criada (sem dupla reserva)', async ({
    page,
  }) => {
    await login(page, rich.email);
    await page.goto('/app/campanhas');
    await page.getByRole('link', { name: 'Corte com saldo' }).click();
    await expect(page.getByText('A Puro Marketing pediu alterações')).toBeVisible();
    await expect(page.getByText('O texto deve indicar o preço do corte.').first()).toBeVisible();
    await page.getByRole('link', { name: 'Corrigir e reenviar' }).click();
    await page.getByLabel('Texto do anúncio').fill('Corte a 3.000 Kz — marque já!');
    await expect(page.getByText('Rascunho guardado')).toBeVisible();
    await page.getByRole('button', { name: 'Continuar para investimento' }).click();
    await page.getByRole('checkbox', { name: /Confirmo o resumo/ }).check();
    await page.getByRole('button', { name: 'Pagar e enviar campanha' }).click();
    await expect(page.getByRole('heading', { name: 'Campanha enviada' })).toBeVisible();
    const org = await db.organization.findFirstOrThrow({ where: { name: rich.company } });
    const res = await db.reservation.findMany({ where: { organizationId: org.id } });
    expect(res.filter((r) => r.status === 'ACTIVE')).toHaveLength(1);
    expect(res.filter((r) => r.status === 'RELEASED')).toHaveLength(1);
  });

  test('5. financeiro: regista cotação e ajuste; não vê o botão de aprovar', async ({ page }) => {
    await adminLogin(page, `financeiro.${stamp}@teste.ao`, ['FINANCE']);
    await page.goto('/admin/financeiro');
    await expect(page.getByText('Ledger equilibrado e caches coerentes.')).toBeVisible();
    await page.getByLabel('Taxa', { exact: true }).fill('951.250000');
    await page.getByLabel('Fonte').fill('BNA (teste financeiro)');
    await page.getByRole('button', { name: 'Registar cotação' }).click();
    await expect(page.getByText('Cotação registada.')).toBeVisible();
    await page.getByLabel('Organização').selectOption({ label: rich.company });
    await page.getByLabel(/Montante \(Kz/).fill('100');
    await page.getByLabel('Motivo').fill('Compensação de teste auditada');
    await page.getByRole('button', { name: 'Registar ajuste' }).click();
    await expect(page.getByText('Ajuste aplicado.')).toBeVisible();
    // Política de devoluções (FIN-3): proposta pré-definida visível e configurável com justificação.
    await expect(page.getByRole('heading', { name: 'Política de devoluções' })).toBeVisible();
    const completed = page.getByLabel('Concluída normalmente');
    await expect(completed).toHaveValue('CHARGE_FEE');
    await expect(page.getByLabel('Cancelada (ou rejeitada) depois de iniciar')).toHaveValue(
      'PROPORTIONAL_FEE',
    );
    await completed.selectOption('PROPORTIONAL_FEE');
    await expect(page.getByRole('button', { name: 'Guardar política' })).toBeDisabled();
    await page.getByLabel('Justificação da alteração').fill('Teste E2E da política');
    await page.getByRole('button', { name: 'Guardar política' }).click();
    await expect(page.getByText('Política actualizada (aplica-se a novas reservas).')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Concluída normalmente')).toHaveValue('PROPORTIONAL_FEE');
    await page.getByLabel('Concluída normalmente').selectOption('CHARGE_FEE');
    await page.getByLabel('Justificação da alteração').fill('Repor a política proposta');
    await page.getByRole('button', { name: 'Guardar política' }).click();
    await expect(page.getByText('Política actualizada (aplica-se a novas reservas).')).toBeVisible();
    await page.goto('/admin/campanhas');
    await page
      .getByRole('row', { name: /Corte com saldo/ })
      .getByRole('link', { name: 'Avaliar' })
      .click();
    await expect(page.getByRole('heading', { name: 'Corte com saldo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aprovar' })).toHaveCount(0);
  });

  test('6. super administrador: todas as páginas da administração carregam sem erros; mapeia conta e aprova', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await adminLogin(page, `super.${stamp}@teste.ao`, ['SUPER_ADMIN']);
    const links = await page
      .locator('aside nav a')
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href')!));
    expect(links.length).toBe(11);
    for (const href of links) {
      await page.goto(href);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.getByText('Sem permissões')).toHaveCount(0);
    }
    await page.goto('/admin/contas');
    await page.getByRole('button', { name: 'Importar contas Meta' }).click();
    await expect(page.getByText('Conta MOCK (sem veiculação)')).toBeVisible();
    // Regra "uma conta por anunciante": se a conta mock já pertence a outro anunciante, o mapeamento é recusado.
    const mock = await db.adAccount.findFirstOrThrow({
      where: { externalId: 'act_mock_000001' },
      include: { assignments: { where: { endedAt: null } } },
    });
    if (mock.assignments.length) {
      await page
        .getByRole('row', { name: /act_mock_000001/ })
        .getByRole('button', { name: 'Mapear' })
        .click();
      await page.getByLabel('Anunciante (organização)').selectOption({ label: rich.company });
      await page.getByRole('button', { name: 'Guardar' }).click();
      await expect(page.getByText(/já está atribuída a outro anunciante/)).toBeVisible();
      await page.keyboard.press('Escape');
    }
    // Conta própria deste anunciante (em produção: importada do Business Manager da agência).
    await db.adAccount.upsert({
      where: { provider_externalId: { provider: 'META', externalId: 'act_mock_000002' } },
      update: {},
      create: {
        provider: 'META',
        externalId: 'act_mock_000002',
        name: 'Conta MOCK 2 (sem veiculação)',
        currency: 'USD',
        status: '1',
        healthStatus: 'OK',
      },
    });
    await page.reload();
    await page
      .getByRole('row', { name: /act_mock_000002/ })
      .getByRole('button', { name: 'Mapear' })
      .click();
    await page.getByLabel('Anunciante (organização)').selectOption({ label: rich.company });
    await page.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText('Mapeamento guardado.')).toBeVisible();
    await page.goto('/admin/campanhas');
    await page
      .getByRole('row', { name: /Corte com saldo/ })
      .getByRole('link', { name: 'Avaliar' })
      .click();
    await page.getByRole('button', { name: 'Aprovar' }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText('Decisão registada.')).toBeVisible();
    const camp = await db.campaign.findFirstOrThrow({ where: { name: 'Corte com saldo' } });
    await expect
      .poll(async () => (await db.campaign.findUniqueOrThrow({ where: { id: camp.id } })).status, {
        timeout: 45_000,
      })
      .toBe('EM_ANALISE_EXTERNA');
    await page.goto('/admin/auditoria');
    await expect(page.getByText('campaign.approve').first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('7. utilizador sem permissões: área administrativa recusada na interface e na API', async ({
    page,
  }) => {
    await login(page, rich.email);
    await page.goto('/admin');
    await expect(page.getByText('Esta área é reservada à equipa da Puro Marketing.')).toBeVisible();
    const api = await page.request.get('/api/admin/dashboard');
    expect(api.status()).toBe(403);
    const fin = await page.request.get('/api/admin/finance/ledger');
    expect(fin.status()).toBe(403);
  });
});

test.describe.serial('requisitos da reunião', () => {
  const tut = { email: `tutorial.${stamp}@teste.ao`, company: 'Tutorial E2E' };

  test('tutorial interactivo: destaque, seguinte/anterior, progresso guardado, saltar e repetir no menu Ajuda', async ({
    page,
  }) => {
    await registerClient(page, 'Cliente Tutorial', tut.company, tut.email, { keepTutorial: true });
    await page.goto('/app');
    const tour = page.getByRole('dialog', { name: 'O seu perfil' });
    await expect(tour).toBeVisible();
    await expect(tour.getByText('Passo 1 de 6')).toBeVisible();
    await expect(page.locator('aside [data-tour="/app/definicoes"]')).toHaveClass(/tour-highlight/);
    await tour.getByRole('button', { name: 'Seguinte' }).click();
    const step2 = page.getByRole('dialog', { name: 'O seu negócio' });
    await expect(step2.getByText('Passo 2 de 6')).toBeVisible();
    await expect(page.locator('aside [data-tour="/app/perfil"]')).toHaveClass(/tour-highlight/);
    await step2.getByRole('button', { name: 'Anterior' }).click();
    await expect(page.getByRole('dialog', { name: 'O seu perfil' })).toBeVisible();
    // O progresso é gravado no servidor (PUT /api/onboarding): esperar pela gravação antes de recarregar.
    const savedNext = page.waitForResponse(
      (r) => r.url().endsWith('/api/onboarding') && r.request().method() === 'PUT' && r.ok(),
    );
    await page
      .getByRole('dialog', { name: 'O seu perfil' })
      .getByRole('button', { name: 'Seguinte' })
      .click();
    await savedNext;
    // Progresso guardado no servidor: ao recarregar retoma no passo 2.
    await expect(page.getByRole('dialog', { name: 'O seu negócio' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'O seu negócio' })).toBeVisible();
    // Lista de configuração calculada a partir de dados reais.
    await expect(page.getByRole('list', { name: 'Configuração inicial' })).toBeVisible();
    // Falha de gravação: o cartão continua aberto e mostra o erro (não fecha sem o servidor confirmar).
    await page.route('**/api/onboarding', (r) =>
      r.request().method() === 'PUT' ? r.abort('failed') : r.continue(),
    );
    await page.getByRole('button', { name: 'Saltar tutorial' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Não foi possível guardar' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'O seu negócio' })).toBeVisible();
    await page.unroute('**/api/onboarding');
    const savedSkip = page.waitForResponse(
      (r) => r.url().endsWith('/api/onboarding') && r.request().method() === 'PUT' && r.ok(),
    );
    await page.getByRole('button', { name: 'Saltar tutorial' }).click();
    await savedSkip;
    await expect(page.getByRole('dialog', { name: 'O seu negócio' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('Passo 2 de 6')).toHaveCount(0);
    // Repetir a partir do menu Ajuda
    await page.getByRole('button', { name: 'Ajuda' }).click();
    await page.getByRole('button', { name: 'Repetir tutorial' }).click();
    await expect(page.getByRole('dialog', { name: 'O seu perfil' })).toBeVisible();
    const u = await db.user.findUniqueOrThrow({ where: { email: tut.email } });
    const p = await db.onboardingProgress.findFirstOrThrow({ where: { userId: u.id } });
    expect(p.restartCount).toBe(1);
    expect(p.dismissedAt).toBeNull();
    // Telemóvel: cartão visível, destaque no botão do menu, sem scroll horizontal
    await page.setViewportSize({ width: 360, height: 780 });
    await expect(page.getByRole('dialog', { name: 'O seu perfil' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page
      .getByRole('dialog', { name: 'O seu perfil' })
      .getByRole('button', { name: 'Fechar tutorial' })
      .click();
  });

  test('negócio não registado ("Outro") é associado automaticamente e reutilizado', async ({ page }) => {
    await login(page, tut.email);
    await page.goto('/app/perfil');
    await page.locator('#businessTypeSlug').selectOption('outro');
    await page.getByLabel('Descreva o seu negócio').fill('Venda de batatas');
    await page.getByRole('button', { name: 'Guardar perfil' }).click();
    await expect(page.getByText(/associado ao público «Supermercado»/)).toBeVisible();
    await page.reload();
    await expect(page.getByText('Negócio associado automaticamente')).toBeVisible();
    // Privacidade: a descrição particular só aparece na pesquisa depois de validada por um administrador
    await page.getByLabel('Pesquisar tipo de negócio').fill('batat');
    await expect(page.getByRole('button', { name: /Venda de batatas/ })).toHaveCount(0);
  });

  test('admin: Desempenho dos Públicos e Negócios associados', async ({ page }) => {
    await adminLogin(page, `publicos.${stamp}@teste.ao`, ['SUPER_ADMIN']);
    await page.goto('/admin/publicos');
    await page.getByRole('link', { name: 'Negócios associados' }).click();
    await expect(page.getByRole('cell', { name: /Venda de batatas/ })).toBeVisible();
    await page.getByRole('link', { name: 'Desempenho dos Públicos' }).click();
    await expect(page.getByRole('heading', { name: 'Desempenho dos Públicos' })).toBeVisible();
    await expect(page.getByText(/Compare apenas públicos com o mesmo objectivo/)).toBeVisible();
  });
});
