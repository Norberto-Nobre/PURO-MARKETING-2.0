# Relatório de testes — PM2.0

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
| 9   | Status externo, rejeição, pausa, conclusão, reconciliação de orçamento, métricas idempotentes                                                           | `campaign-flow.int.test.ts`                                                    |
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
