# PROGRESS — PM2.0

Legenda de integrações: IMPLEMENTADA E TESTADA EM SANDBOX · TESTADA EM MOCK · CONFIGURADA MAS NÃO VERIFICADA · BLOQUEADA · NÃO DISPONÍVEL.

## Fases

| Fase                                                                                    | Estado                                                                                                                      | Notas                                                                                  |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A — monorepo, MySQL/Redis, migrations, seed, auth/RBAC/multi-tenancy, design system, CI | ✅ Concluída                                                                                                                | 3 migrations, 49 tabelas, triggers/CHECKs; CI criado (não executado por falta de push) |
| B — perfil, dashboard, contas, criativos, carteira/ledger, pricing, checkout            | ✅ Concluída                                                                                                                |                                                                                        |
| C — AppyPay, webhooks, idempotência, reconciliação, testes financeiros                  | ✅ Código + testes com FAKE · ⛔ sandbox real bloqueada                                                                     | credenciais/documentação                                                               |
| D — Meta OAuth/activos, conta gestora, Audience Engine (62), 2 passos, preview          | ✅ Código + testes com MOCK · ⛔ Meta real bloqueada                                                                        | credenciais/App Review                                                                 |
| E — aprovação, worker, PAUSED, sync status/métricas, relatórios, notificações           | ✅ Concluída (mock)                                                                                                         | e-mail só com SMTP                                                                     |
| F — admin completo, planos, IA, leads, adapters restantes, feature flags                | ✅ Admin, flags, adapters normalizados · ⚪ IA/leads/inbox/planos comerciais dependem de fornecedores e decisões comerciais | mostrados como indisponíveis com motivo                                                |
| G — QA, segurança, docs, build, ensaio local de instalação, commit/push/PR              | ✅ excepto push/PR                                                                                                          | push recusado: GitHub App sem acesso ao repositório                                    |

## Auditoria técnica e funcional (2026-12-02)

✅ Concluída. 39 achados (6 críticos), 33 corrigidos e 6 documentados ou dependentes de decisão externa. As integrações foram confrontadas com a documentação oficial Meta e AppyPay (agora acessível). Dependências: 0 vulnerabilidades. CI com MySQL 8.0 e 8.4. Ver [AUDIT-REPORT.md](AUDIT-REPORT.md), [HOMOLOGACAO-META.md](HOMOLOGACAO-META.md), [HOMOLOGACAO-APPYPAY.md](HOMOLOGACAO-APPYPAY.md) e [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md).

## Estado das integrações

| Integração                           | Estado                         | Diferença mock / sandbox / produção                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AppyPay (GPO/REF/UMM)                | CONFIGURADA MAS NÃO VERIFICADA | FAKE (dev/test/demo, proibido em produção) testado ponta-a-ponta; cliente real **alinhado com a documentação oficial** (2026-12-02) e com testes de contrato; UMM desactivado (sem documentação); sandbox e produção exigem credenciais e homologação; produção exige `REAL_PAYMENTS_ENABLED=true` + `APPYPAY_ENV=production` |
| Meta Marketing API                   | CONFIGURADA MAS NÃO VERIFICADA | MOCK cria objectos `mock_*` sem rede (conta em USD, como na realidade: a Meta não suporta AOA); real cria em PAUSED só com `AD_PUBLICATION_ENABLED`; activa só com `META_PUBLICATION_ENABLED`                                                                                                                                 |
| Facebook Login for Business          | CONFIGURADA MAS NÃO VERIFICADA | em modo mock cria activos "DEMO" claramente marcados                                                                                                                                                                                                                                                                          |
| WhatsApp (destino click-to-WhatsApp) | TESTADA EM MOCK                | inbox Cloud API: NÃO DISPONÍVEL                                                                                                                                                                                                                                                                                               |
| Google Ads/YouTube, TikTok, LinkedIn | NÃO DISPONÍVEL                 | interface pronta, falha explícita                                                                                                                                                                                                                                                                                             |
| IA (texto/imagem/vídeo)              | NÃO DISPONÍVEL                 | sem fornecedor configurado                                                                                                                                                                                                                                                                                                    |
| E-mail SMTP                          | NÃO DISPONÍVEL (desligado)     | caixa de saída em memória em dev/test                                                                                                                                                                                                                                                                                         |
| Armazenamento S3                     | CONFIGURADA MAS NÃO VERIFICADA | local testado                                                                                                                                                                                                                                                                                                                 |

## Desbloqueios necessários (passos exactos)

1. **GitHub**: ligar a conta em https://claude.ai/connect-github e instalar a Claude GitHub App no repositório `Norberto-Nobre/PURO-MARKETING-2.0` (ou pedir ao dono); depois `git push -u origin claude/beautiful-cerf-ag428d`.
2. **AppyPay**: documentação v2.0 contratual + credenciais sandbox → `INTEGRATIONS-APPYPAY.md` (Homologação).
3. **Meta**: app, Business Verification, App Review, System User → `INTEGRATIONS-META.md`.
4. **Jurídico/fiscal**: ver checklist em `DEPLOY-HOSTINGER-CLOUDPANEL.md` §11.

## Riscos conhecidos / próximos passos

- Campos e caminhos AppyPay assumidos a partir da convenção pública — confirmar antes de produção.
- Prisma 6 (suportado) → planear migração para Prisma 7 (driver adapters).
- Multiplataforma (campanha-pai/filhas) não implementada: MVP = um fornecedor por campanha (modelo `campaign_platforms` pronto).
- Recibos são internos não fiscais; faturação certificada AGT por integrar.
- Edição de alterações materiais pelo admin com reconfirmação do cliente: o admin pede alterações e o cliente reenvia (nova versão); ajustes técnicos não materiais de segmentação via templates versionados.
