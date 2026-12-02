# Arquitectura PM2.0

## Versões efectivamente usadas (fixadas no `package-lock.json`)

| Componente          | Versão                                | Nota                                                                                                                           |
| ------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Node.js             | 22 LTS (testado em 22.23)             | `.nvmrc`                                                                                                                       |
| TypeScript          | 5.9.3                                 |                                                                                                                                |
| Next.js / React     | 15.5.29 / 19.3.1                      | Linha 15.5 mantida com backports de segurança; Next 16 avaliado mas não adoptado nesta fase (mudanças de middleware/turbopack) |
| Tailwind CSS        | 3.4.19                                | componentes no estilo shadcn/ui escritos no repositório                                                                        |
| NestJS              | 11.2.12                               | Express 5                                                                                                                      |
| Prisma              | 6.19.3                                | Prisma 7/8 exigem driver adapters/`prisma.config.ts`; migração planeada                                                        |
| MySQL               | 8.0.46 (testado) — compatível 8.4 LTS | InnoDB, utf8mb4                                                                                                                |
| Redis / BullMQ      | 7.x / 5.81.6                          | Redis nunca é fonte de verdade                                                                                                 |
| Vitest / Playwright | 3.2.7 / 1.65.2                        |                                                                                                                                |
| argon2              | 0.45.2                                | Argon2id (m=19 MiB, t=2, p=1)                                                                                                  |

## Visão geral

```
Browser ──HTTPS──► NGINX (CloudPanel)
                    ├── /      → Next.js (127.0.0.1:3000)
                    └── /api/  → NestJS API (127.0.0.1:4000) ──► MySQL 8 (fonte de verdade)
                                         │                         ▲
                                         └── outbox_events ────────┘
Worker (BullMQ) ◄── Redis ◄── outbox relay (worker) ── publication_jobs / payments polling / sync
   │
   ├── AppyPay API v2.0 (servidor-servidor)
   └── Meta Graph API (System User da Puro Marketing)
```

- **API e worker partilham `@pm2/domain`**: as mesmas funções transaccionais (ledger, aprovação, publicação) são usadas em ambos.
- **Transactional outbox**: a aprovação cria, na mesma transacção MySQL, `approvals` + `publication_jobs` (único por aprovação) + `outbox_events`. O worker entrega à fila BullMQ (pelo menos uma vez); o processamento é idempotente (`publication_jobs` com claim atómico). Um job de recuperação re-enfileira jobs persistidos se o Redis perder estado.

## Máquina de estados da campanha

`RASCUNHO → AGUARDANDO_PAGAMENTO → AGUARDANDO_APROVACAO → APROVADA → EM_PUBLICACAO → EM_ANALISE_EXTERNA → AGENDADA/ACTIVA → PAUSADA/CONCLUIDA`, mais `ALTERACOES_SOLICITADAS`, `REJEITADA_INTERNA`, `REJEITADA_EXTERNA`, `CANCELADA`, `ERRO_PUBLICACAO`, `EM_RECONCILIACAO`. Transições e actores permitidos em `packages/contracts/src/state-machine.ts`; cada transição grava `campaign_status_history`. Estados externos (effective_status, revisão) ficam em `campaign_platforms`/`external_campaign_objects`, separados do estado interno; pagamentos em `payment_intents`; aprovações em `approvals`; execução em `publication_jobs`.

## Fluxo financeiro (ledger)

Convenção: débito > 0, crédito < 0, soma por lançamento = 0. Contas do cliente (passivo): `CLIENT_AVAILABLE`, `CLIENT_RESERVED`. Sistema: `PAYMENT_CLEARING`, `MEDIA_PAYABLE`, `FEE_REVENUE`, `TAX_PAYABLE`, `ADJUSTMENTS`.

| Operação                    | Linhas                                                                      |
| --------------------------- | --------------------------------------------------------------------------- |
| Pagamento confirmado        | +PAYMENT_CLEARING / −CLIENT_AVAILABLE                                       |
| Reserva                     | +CLIENT_AVAILABLE / −CLIENT_RESERVED                                        |
| Envio à plataforma (taxa)   | +CLIENT_RESERVED / −FEE_REVENUE / −TAX_PAYABLE                              |
| Reconciliação final (mídia) | +CLIENT_RESERVED / −MEDIA_PAYABLE (gasto real, limitado ao orçamento)       |
| Libertação                  | +CLIENT_RESERVED / −CLIENT_AVAILABLE                                        |
| Ajuste                      | ±ADJUSTMENTS / ∓CLIENT_AVAILABLE (motivo; > 100.000 Kz exige 2.º aprovador) |

Concorrência: `SELECT … FOR UPDATE` na carteira e na reserva; chaves idempotentes únicas; `CHECK` na BD impede saldos em cache negativos; triggers bloqueiam UPDATE/DELETE em `ledger_entries`, `ledger_lines` e `audit_logs`. O saldo é sempre derivável do ledger (`ledgerBalances`) e a deriva do cache é detectada e alertada (nunca corrigida silenciosamente).

## Modelo de dados (ERD resumido)

```mermaid
erDiagram
  users ||--o{ sessions : tem
  users ||--o{ memberships : pertence
  users ||--o{ user_roles : tem
  roles ||--o{ role_permissions : concede
  permissions ||--o{ role_permissions : ""
  organizations ||--o{ memberships : ""
  organizations ||--|| business_profiles : ""
  organizations ||--|| wallets : ""
  organizations ||--o{ campaigns : ""
  organizations ||--o{ creatives : ""
  organizations ||--o{ connected_accounts : ""
  connected_accounts ||--o| oauth_credentials : "token cifrado"
  connected_accounts ||--o{ platform_assets : ""
  ad_accounts ||--o{ account_assignments : "1 activa por org/fornecedor"
  campaigns ||--o{ campaign_versions : "snapshots"
  campaigns ||--o{ campaign_status_history : ""
  campaigns ||--o{ approvals : "por versão"
  campaigns ||--o{ campaign_platforms : ""
  approvals ||--|| publication_jobs : "único"
  campaigns ||--o{ external_campaign_objects : "idempotency_key"
  campaigns ||--o{ metrics_daily : ""
  campaigns ||--o{ reservations : ""
  ledger_entries ||--o{ ledger_lines : "soma = 0"
  ledger_accounts ||--o{ ledger_lines : ""
  payment_intents ||--o{ payment_transactions : ""
  payment_intents ||--o| invoices_or_receipts : ""
  audience_templates ||--o{ audience_template_versions : ""
```

Tabelas: users, sessions, user_tokens, roles, permissions, role_permissions, user_roles, organizations, memberships, invitations, business_profiles, brands, oauth_states, connected_accounts, oauth_credentials, platform_assets, ad_accounts, account_assignments, creatives, audience_templates, audience_template_versions, campaigns, campaign_versions, campaign_platforms, approvals, external_campaign_objects, campaign_status_history, metrics_daily, wallets, ledger_accounts, ledger_entries, ledger_lines, reservations, payment_intents, payment_transactions, webhook_events, fx_quotes, fee_rules, invoices_or_receipts, plans, subscriptions, notifications, leads, support_tickets, publication_jobs, outbox_events, audit_logs, platform_settings (49 + `_prisma_migrations`).

Índices compostos tenant/estado/data (ex.: `campaigns(organization_id, status, created_at)`), chaves únicas para IDs externos com escopo de fornecedor/conta (`external_campaign_objects(provider, ad_account_ext_id, object_type, external_id)`), idempotência (`payment_intents(organization_id, idempotency_key)`, `ledger_entries.idempotency_key`, `webhook_events(provider, dedupe_key)`).

## API (resumo)

`/api/auth/*`, `/api/organizations`, `/api/memberships`, `/api/business-profile`, `/api/business-types`, `/api/creatives`, `/api/campaigns` (+ `options`, `quote`, `:id/submit|pause|cancel|duplicate|request-reactivation|metrics`), `/api/wallet`, `/api/wallet/topup`, `/api/payments`, `/api/receipts`, `/api/webhooks/appypay`, `/api/integrations/{provider}/connect|callback|assets|disconnect`, `/api/notifications`, `/api/reports/summary|export.csv`, `/api/leads`, `/api/support/tickets`, `/api/admin/{dashboard,campaigns,accounts,organizations,users,finance/*,audiences,settings,audit,jobs,notifications,support,plans}`, `/api/health`, `/api/ready`. OpenAPI em `/api/docs` (desactivado em produção).

Ownership: todas as rotas de cliente exigem `RequireOrg` — o `x-org-id` só é aceite após verificação de membership activa no servidor; todas as consultas filtram por `organizationId`.

## Proxy e rotas

Produção: o NGINX encaminha `/api/` **directamente** para a API (preserva corpo bruto dos webhooks, cookies e cabeçalhos) e `/` para o Next.js. O `rewrite` do Next.js para `/api` existe para desenvolvimento e como fallback. Callbacks estáveis: `https://DOMINIO/api/webhooks/appypay` e `https://DOMINIO/api/integrations/meta/callback`.
