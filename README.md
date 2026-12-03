# PM2.0 — Puro Marketing 2.0

SaaS da **Puro Marketing** (Angola) para empresas criarem publicidade nas redes sociais em **dois passos**, pagarem em **kwanzas** (AppyPay ou saldo pré-pago), serem **avaliadas pela equipa** e publicarem através das contas publicitárias geridas pela agência.

> Estado: MVP funcional e testado com **pagamentos FAKE** e **adapter Meta MOCK**. As integrações reais AppyPay e Meta foram **alinhadas com a documentação oficial** na auditoria de 2026-12-02, mas **não verificadas** (faltam credenciais e homologação). Ver [docs/AUDIT-REPORT.md](docs/AUDIT-REPORT.md), [docs/PROGRESS.md](docs/PROGRESS.md) e [docs/TEST-REPORT.md](docs/TEST-REPORT.md).

## Arquitectura

Monólito modular + worker separado, monorepo npm workspaces (TypeScript):

| Pasta                   | Conteúdo                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`              | Next.js 15 (App Router), Tailwind, componentes estilo shadcn/ui próprios, React Hook Form + Zod, Recharts                          |
| `apps/api`              | NestJS 11 — REST `/api`, Swagger (`/api/docs` fora de produção), sessão por cookie httpOnly, CSRF, rate limit, RBAC, multi-tenancy |
| `apps/worker`           | BullMQ + Redis: outbox relay, publicação, sincronização, polling de pagamentos, reconciliação                                      |
| `packages/config`       | Validação de ambiente (Zod), regras _fail closed_                                                                                  |
| `packages/contracts`    | Enums, esquemas Zod, preço/calendário (Africa/Luanda), máquina de estados, catálogo de 62 negócios, capacidades                    |
| `packages/database`     | **Prisma 6 + MySQL 8** (fonte única do schema), migrations, seed idempotente, bootstrap de admin                                   |
| `packages/integrations` | Cliente AppyPay v2.0, provedor FAKE, Graph API/Meta adapter, mock, adapters Google/TikTok/LinkedIn indisponíveis                   |
| `packages/domain`       | Lógica de negócio partilhada: ledger, pagamentos, campanhas, aprovação, publicação, sync, armazenamento, cifra, TOTP               |

Detalhe e ERD: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Adaptações face à estrutura indicativa: `packages/ui` foi substituído por `apps/web/components/ui` (só a web usa UI) e foi acrescentado `packages/domain` para a API e o worker partilharem exactamente as mesmas regras.

## Requisitos

Node.js 22 LTS (≥ 22.12), npm 10, MySQL 8.0 ou 8.4 LTS (recomendado 8.4; o 8.0 atingiu o fim de vida), Redis 7.x. Docker opcional (só para MySQL/Redis locais).

## Arranque local

```bash
cp .env.example .env            # preencher DATABASE_URL, REDIS_URL, AUTH_SECRET, TOKEN_ENCRYPTION_KEY, STORAGE_LOCAL_PATH
docker compose up -d            # MySQL 8 + Redis em 127.0.0.1 (ou use instalações locais)
npm ci
npm run build:packages          # compila os pacotes partilhados e gera o Prisma Client
npm run db:deploy               # migrations
npm run db:seed                 # papéis, permissões, 62 templates de público (idempotente)
npm run build -w apps/api -w apps/worker
npm run dev:api                 # http://127.0.0.1:4000/api  (docs: /api/docs)
npm run dev:worker
npm run dev:web                 # http://localhost:3000 (proxy /api → API)
```

Dados de demonstração (apenas development/test/demo): `SEED_DEMO=true DEMO_PASSWORD=... npm run db:seed`.
O utilizador MySQL precisa de `TRIGGER`; com binlog activo, configure `log_bin_trust_function_creators=1` (ver docs de deploy).

## Scripts

| Comando                                                       | Descrição                                                                                             |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm run build`                                               | Build de pacotes, API, worker e web                                                                   |
| `npm run lint` / `npm run format:check` / `npm run typecheck` | Qualidade                                                                                             |
| `npm run test:unit`                                           | Vitest (91 testes)                                                                                    |
| `npm run test:integration`                                    | Vitest contra MySQL real isolado `pm2_test` (48 testes, protegido contra outras BD)                   |
| `npm run test:e2e`                                            | Playwright contra API + worker + web + MySQL + Redis (BD `pm2_e2e_test`; 14 cenários, incl. 7 perfis) |
| `npm run env:check` / `npm run secrets:scan`                  | Validação de `.env.example` e procura de segredos                                                     |
| `npm run db:deploy` / `db:seed`                               | Migrations e seed                                                                                     |
| `npm run bootstrap-admin -w packages/database`                | Primeiro Super Administrador (password via ficheiro)                                                  |

## Documentação

- [REQUISITOS-ULTIMA-REUNIAO.md](docs/REQUISITOS-ULTIMA-REUNIAO.md) — requisitos da última reunião: rastreabilidade, testes e decisões pendentes (2026-12-03)
- [AUDIT-REPORT.md](docs/AUDIT-REPORT.md) — auditoria técnica e funcional (2026-12-02)
- [PRODUCTION-CHECKLIST.md](docs/PRODUCTION-CHECKLIST.md) — passagem a produção
- [HOMOLOGACAO-APPYPAY.md](docs/HOMOLOGACAO-APPYPAY.md) · [HOMOLOGACAO-META.md](docs/HOMOLOGACAO-META.md) — homologação com citações da documentação oficial
- [PROGRESS.md](docs/PROGRESS.md) — estado por fase e por integração
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — arquitectura, ERD, fluxos, versões
- [CLIENTE.md](docs/CLIENTE.md) · [ADMIN.md](docs/ADMIN.md) — guias de utilização
- [INTEGRATIONS-APPYPAY.md](docs/INTEGRATIONS-APPYPAY.md) · [INTEGRATIONS-META.md](docs/INTEGRATIONS-META.md) · [INTEGRATIONS-OTHER.md](docs/INTEGRATIONS-OTHER.md)
- [SECURITY.md](docs/SECURITY.md) — ameaças, incidentes, rotação de chaves, protecção de dados
- [DEPLOY-HOSTINGER-CLOUDPANEL.md](docs/DEPLOY-HOSTINGER-CLOUDPANEL.md) — instalação, actualização, backup, rollback, checklist de produção
- [TEST-REPORT.md](docs/TEST-REPORT.md) — evidências de testes

## Regras inegociáveis implementadas

- Segmentação automática: o cliente não escolhe localização, idade, interesses nem posicionamentos — o público vem do modelo publicado pela administração (Angola, todo o país, por defeito) e fica congelado na versão submetida.
- Pagamento **não** publica: confirmação → reserva → aprovação humana versionada → worker revalida → criação em `PAUSED` → activação só com `AD_PUBLICATION_ENABLED` + `META_PUBLICATION_ENABLED`.
- Dinheiro em cêntimos inteiros (BIGINT), ledger de dupla entrada imutável (triggers MySQL), sem saldo negativo.
- Nenhum teste gasta dinheiro, cobra clientes, cria anúncios activos ou envia mensagens reais. Produção desligada por defeito.
