# Relatório de testes — PM2.0

## Restauração da identidade visual e preparação da homologação (2026-12-04) — local

| Etapa                                                                 | Resultado                                                                                 |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Lint (ESLint), formato (Prettier), typecheck                          | ✅                                                                                        |
| Verificação de cores (`npm run brand:check`)                          | ✅ apenas a paleta oficial (também no CI)                                                 |
| Build (pacotes, API, worker, web de produção)                         | ✅                                                                                        |
| Unitários (Vitest)                                                    | ✅ **158/158** (+20: `normalizeAoPhone`, `registerSchema` Individual/Empresa, `remember`) |
| Integração em MySQL real                                              | ✅ **74/74**                                                                              |
| E2E Playwright (`flow` 7 + `personas` 10 + `identity` 7 + capturas 3) | ✅ **27/27**                                                                              |
| Migrações (`migrate deploy` em base limpa de E2E)                     | ✅ inclui `20261204120000_registration_account_type`                                      |
| Segredos (`secrets:scan`) / `npm audit`                               | ✅ sem segredos · 0 vulnerabilidades; gitleaks corre no CI                                |
| `.env.example` (`env:check`)                                          | ✅                                                                                        |
| Config de produção recusa FAKE/MOCK                                   | ✅ verificado com `loadConfig()`                                                          |
| CI GitHub Actions (MySQL 8.0 e 8.4)                                   | ver o PR                                                                                  |

Novos E2E (`identity.spec.ts`): redireccionamentos `/login`→`/entrar` e `/register`→`/registar`; textos institucionais exactos; mostrar/ocultar palavra-passe; botões sociais desactivados com motivo; vídeo `muted/loop/autoplay/playsInline`; `prefers-reduced-motion` → sem vídeo; telemóvel `+244 923 000 000` gravado como `+244923000000`; organização `COMPANY`; cookie `pm2_session` de sessão (sem expiração) sem "Manter sessão iniciada" e persistente com a opção; painel do cliente sem scroll horizontal em 360/390/768/1024/1280/1440/1920 px.

Capturas: `docs/screenshots/design-homologacao/` (1440×900, 1920×1080, 390×844, 360×800; login, registo, dashboard, campanhas, carteira, administração) — dados fictícios da BD de teste.

**Não verificado (sem acesso/autorização):** instalação na demo, OAuth Meta real, criação real em PAUSED, AppyPay sandbox/produção, webhook real atrás do NGINX. Procedimentos em DEPLOY §12, HOMOLOGACAO-META §6 e HOMOLOGACAO-APPYPAY §4.

## Requisitos da última reunião (2026-12-03) — estado actual

| Etapa                                                       | Resultado                                                                                                  |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Lint, formato, typecheck, build (pacotes, API, worker, web) | ✅                                                                                                         |
| Unitários (Vitest 4)                                        | ✅ **138/138** (+29: catálogo/associação, motor de públicos, FX, config Meta, adaptador Meta, publicações) |
| Integração em MySQL real (`pm2_test`)                       | ✅ **74/74** (+11 em `meeting-requirements.int.test.ts`)                                                   |
| E2E Playwright (`flow.spec` 7 + `personas.spec` 10)         | ✅ **17/17**                                                                                               |
| CI GitHub Actions                                           | matriz MySQL 8.0 e 8.4 (ver o PR empilhado)                                                                |

Novos testes: Angola automática e segmentação do cliente ignorada; associação "Venda de batatas" → Supermercado,
reutilização por outra empresa, histórico imutável e revisão humana; versionamento (nova versão do modelo não altera
campanha submetida); Desempenho dos Públicos (agregação, custo por resultado, semanas, exclusão de dados de teste,
permissões); ecrã preparatório e exactamente dois passos; Página escolhida no rascunho; publicações existentes (só GET,
DEMO, isolamento entre organizações); uma autorização activa por plataforma (409 sem apagar nada); tutorial
(auto-início, progresso persistido, saltar, repetir no menu Ajuda, telemóvel); taxa de câmbio de recurso (cotação
versionada única, auditada, não altera outras moedas); validação das 5 variáveis Meta (ACTIVE recusado).

Defeito real encontrado pelos E2E e corrigido: um rascunho novo com uma só Página saltava o ecrã preparatório.

### Verificação para integração do PR #3 (após o PR #2 no `main`)

Problemas encontrados e corrigidos:

1. **Privacidade das descrições de negócio:** a pesquisa mostrava a outras empresas descrições ainda não revistas
   (AUTO_ASSOCIATED). Agora só aparecem depois de confirmadas por um administrador (CONFIRMED) e a resposta ao
   cliente devolve sempre o seu próprio texto. Testes: integração (invisível antes, visível depois da confirmação) e E2E.
2. **"Saltar tutorial":** fechava antes de a gravação terminar e ignorava erros. Agora espera pela confirmação do
   servidor; se falhar, o cartão fica aberto com mensagem de erro. Teste E2E com a gravação interrompida.
3. **Públicos existentes sem Angola:** não havia forma de os actualizar em massa. Novo "Aplicar Angola" (nova versão
   publicada, motivo auditado, idempotente); campanha submetida antes mantém o público congelado. Teste de integração.
4. **Várias empresas:** um rascunho aceitava uma Página de outra empresa do mesmo utilizador (a publicação já a
   recusava). Agora é recusada no rascunho (`PAGE_NOT_AUTHORIZED`). Teste de integração com duas empresas do mesmo
   utilizador (perfil, ligações, Páginas, publicações, tutorial e campanhas isolados).
5. **Variáveis Meta:** `META_BUSINESS_MANAGER_ID` e `META_CAMPAIGN_DEFAULT_STATUS` eram validadas mas não usadas pelo
   adaptador. Agora a descoberta de contas usa o Business Manager e o estado inicial (só PAUSED) é aplicado. Testes
   unitários; documentação em `INTEGRATIONS-META.md`, `DEPLOY-HOSTINGER-CLOUDPANEL.md`, `HOMOLOGACAO-META.md`.

## Execução da auditoria (2026-12-02)

| Etapa                                                                | Resultado                                                                 |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `npm audit`                                                          | ✅ **0 vulnerabilidades** (eram 10: 2 críticas, 6 altas)                  |
| Lint, formato, typecheck, build (pacotes, API, worker, web)          | ✅                                                                        |
| Unitários (Vitest 4)                                                 | ✅ **109/109** (91 + 18 da política de devoluções)                        |
| Integração em MySQL real (`pm2_test`)                                | ✅ **63/63** (48 + 15 da política de devoluções)                          |
| E2E Playwright na stack completa (`flow.spec` 7 + `personas.spec` 7) | ✅ **14/14**, em 2 execuções consecutivas                                 |
| CI GitHub Actions                                                    | matriz **MySQL 8.0 e 8.4** (ver resultado no fim deste documento)         |
| Ensaio PM2 em `NODE_ENV=production`                                  | ✅ 3 processos `online` (fork), `/api/ready` → `ready`, `/api/docs` → 404 |
| Backup e restauro em BD isolada                                      | ✅ (secção histórica abaixo)                                              |

Novos testes desta auditoria:

- **AppyPay:** payloads dos exemplos oficiais (GPO, REF, códigos 100/101), timeout/5xx/409 sem nova cobrança, consulta só por id, webhook forjado com id alheio recusado, REF persistida.
- **Meta:**
  - click-to-WhatsApp conforme o guia;
  - `CREDIT` + `special_ad_category_country`;
  - vídeo com `image_url`;
  - moeda AOA recusada;
  - _offsets_ USD/JPY e paginação de Insights.
- **Segurança:** rotação real de chaves, formato antigo legível, anti-replay TOTP, MFA da administração expira às 12 h, organização suspensa só em leitura.
- **Notificações por e-mail:** desligadas por defeito; quando ligadas, envio único e registo de falhas.
- **Política de devoluções (FIN-3):** rejeição interna e externa antes da veiculação, cancelamento antes da publicação, falha técnica (com e sem evidência), cancelamento depois de iniciar (taxa proporcional), conclusão normal, período terminado sem veiculação; nada devolvido antes do prazo de reporte nem com falha na leitura final do gasto; execuções concorrentes com efeito único; política congelada na reserva; limite `refunded ≤ consumed` na aplicação e na BD; API com permissões e auditoria; E2E do formulário na administração. Unitários com varrimento de invariantes (soma = total contratado, nada negativo, nunca acima do contratado).
- **Auditoria funcional por perfil (E2E):** cliente novo, com saldo, sem saldo, gestor de tráfego, financeiro, super administrador e utilizador sem permissões.

Defeitos encontrados e corrigidos: ver [AUDIT-REPORT.md](AUDIT-REPORT.md) (42 achados; 38 corrigidos, 4 de severidade baixa aceites).

---

## Histórico — execução inicial (antes da auditoria)

Execução: 2026-12-02, ambiente de desenvolvimento (contentor Ubuntu 24.04, Node 22.23.5, MySQL 8.0.46, Redis 7). Sem segredos reais; pagamentos **FAKE**, Meta **MOCK**. Nenhum pagamento, anúncio ou mensagem real.

## Resumo

| Etapa                  | Comando                                                                                      | Resultado                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Lint                   | `npm run lint`                                                                               | ✅ 0 erros                                                                          |
| Formato                | `npm run format:check`                                                                       | ✅                                                                                  |
| Typecheck              | `npm run typecheck` (todos os workspaces)                                                    | ✅                                                                                  |
| Build                  | `npm run build` (pacotes, API, worker, web — 37 rotas Next.js)                               | ✅                                                                                  |
| Unitários              | `npm run test:unit`                                                                          | ✅ **76/76** (7 ficheiros)                                                          |
| Integração MySQL       | `npm run test:integration` (BD `pm2_test`, guardada)                                         | ✅ **43/43** (4 ficheiros, ~30 s)                                                   |
| E2E Playwright         | `npm run test:e2e` (API + worker + web build de produção + MySQL + Redis, BD `pm2_e2e_test`) | ✅ **7/7** (~45 s), repetido 3× sem falhas                                          |
| Migrations em BD vazia | `prisma migrate deploy` em `pm2_test`/`pm2_e2e_test` recriadas                               | ✅ 3 migrations                                                                     |
| Seed idempotente       | `node dist/seed.js` 2×                                                                       | ✅ 6 papéis, 62 templates (sem duplicados)                                          |
| Arranque e saúde       | `node apps/api/dist/main.js` → `/api/health`, `/api/ready`                                   | ✅ `{"status":"ready","checks":{"mysql":true,"redis":true}}`                        |
| Backup/restauro        | `scripts/backup.sh` + `scripts/restore-test.sh` em BD isolada                                | ✅ 3 migrations, 0 lançamentos desequilibrados, 6 triggers activos; dados idênticos |
| Segredos               | `npm run secrets:scan`, `npm run env:check`                                                  | ✅ 0 ocorrências; `.env.example` com 56 variáveis vazias                            |

## Cobertura dos casos obrigatórios (secção 17)

| #   | Caso                                                                                                                                                    | Onde                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1   | Registo, login, recuperação, verificação, MFA admin, papéis, isolamento entre tenants (incl. via API com `x-org-id` forçado)                            | `api.int.test.ts`, E2E 1/3/7                                                   |
| 2   | Perfil, tipo pesquisável, ≥ 50 templates (62), fallback/Outro, objectivo/formatos por capacidade                                                        | `catalog.test.ts`, `totp.test.ts` (Audience Engine), E2E 1                     |
| 3   | Campanha em exactamente dois passos, autosave, validações, upload, preview, mobile                                                                      | `campaign-flow.int.test.ts`, E2E 2/5                                           |
| 4   | Calendário inclusivo 10–16 = 7 dias; 1.355 Kz × 7 = 9.485 Kz; 10–18 = 9 dias e 12.195 Kz; fuso, datas inválidas, limites, arredondamento, taxa separada | `pricing.test.ts`; E2E 2 confirma 9.485 Kz e total 10.907,75 Kz na UI          |
| 5   | Saldo suficiente/insuficiente, duas reservas concorrentes sem double spend, reserva/consumo/libertação, ajustes auditáveis, reconciliação e deriva      | `ledger.int.test.ts`, `campaign-flow.int.test.ts`                              |
| 6   | AppyPay: webhook repetido/concorrente, valor errado, inválido, fora de ordem, timeout, pendente, confirmado, cancelamento, expiração; mock hermético    | `appypay.test.ts`, `payments.int.test.ts`                                      |
| 7   | Campanha paga não publica antes da aprovação; admin sem permissão não aprova; nova versão invalida aprovação; falha financeira bloqueia                 | `campaign-flow.int.test.ts`, `api.int.test.ts`                                 |
| 8   | Meta OAuth (state, URL), activos sem permissão, conta não mapeada, publish paused, falha parcial, retries, sem duplicados                               | `meta.test.ts`, `campaign-flow.int.test.ts`                                    |
| 9   | Status externo, rejeição, pausa, conclusão, reconciliação de orçamento e devoluções, métricas idempotentes                                              | `campaign-flow.int.test.ts`, `settlement.int.test.ts`                          |
| 10  | Botões/fluxos em desktop/mobile, loading/erro/vazio, links                                                                                              | E2E 5/6 (todas as páginas do menu sem erros JS, sem botões sem nome acessível) |
| 11  | Rate limit (429), segredos não expostos, CSRF, IDOR, uploads inválidos, webhook, logs redigidos                                                         | `api.int.test.ts`, `appypay.test.ts` (sanitize)                                |
| 12  | Migrations em BD vazia, seed idempotente, build, start, health/readiness, backup/restore em BD de teste                                                 | ver tabela acima                                                               |

## Defeitos reais encontrados e corrigidos durante os testes

1. Regex de telefone angolano exigia o prefixo 244 (rejeitava "923 000 000").
2. Cliente não podia pausar uma campanha em análise externa (transição em falta).
3. Truncagem de teste usava ligações diferentes (`FOREIGN_KEY_CHECKS` por sessão) — corrigido para uma única ligação.
4. Overflow horizontal a 360 px na Carteira (itens de grelha sem `min-w-0`).
5. `/editar` de uma campanha já enviada não redireccionava para o detalhe.
6. Triggers de instrução única guardavam o `;` final, tornando os dumps impossíveis de restaurar — nova migration com `BEGIN…END`.
7. Endpoint de simulação (dev) bloqueado por CSRF nos testes.

## Evidências visuais

Capturas reais da stack E2E em `docs/screenshots/`: `dashboard-{360,390,768,1440}.png`, `wizard-{360,390,768,1440}.png`.

## O que NÃO foi verificado (e porquê)

| Item                                         | Motivo                                                          | Como verificar                          |
| -------------------------------------------- | --------------------------------------------------------------- | --------------------------------------- |
| AppyPay sandbox/produção real                | Sem credenciais; documentação inacessível pela rede do ambiente | `INTEGRATIONS-APPYPAY.md` → Homologação |
| Meta Graph API real (OAuth, leitura, PAUSED) | Sem app/credenciais; `developers.facebook.com` inacessível      | `INTEGRATIONS-META.md` → passos 6–9     |
| E-mail SMTP real                             | Desligado por regra (sem envio em testes)                       | configurar SMTP e testar recuperação    |
| S3                                           | Sem bucket; driver implementado, não executado                  | configurar S3 e carregar um criativo    |
| Implantação no VPS Hostinger                 | Sem autorização de acesso ao servidor                           | `DEPLOY-HOSTINGER-CLOUDPANEL.md`        |
| CI GitHub Actions                            | Workflow criado; push bloqueado (sem permissão do GitHub App)   | após push, ver separador Actions        |
| Testes E2E multi-browser                     | Apenas Chromium (pré-instalado)                                 | `npx playwright install` no CI          |
