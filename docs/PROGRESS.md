# PROGRESS — PM2.0

Legenda de integrações: IMPLEMENTADA E TESTADA EM SANDBOX · TESTADA EM MOCK · CONFIGURADA MAS NÃO VERIFICADA · BLOQUEADA · NÃO DISPONÍVEL.

## Restauração da identidade visual e preparação da homologação real (2026-12-04)

Branch `claude/identidade-visual-homologacao-real`. Estados: **IMPLEMENTADO** · **TESTADO LOCALMENTE** · **TESTADO NO CI** · **HOMOLOGADO COM SERVIÇO REAL** · **PENDENTE**.

| Item                                                                                               | Estado                                                      |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Tokens da paleta oficial (5 cores), Tailwind remapeado, `brand:check` no CI                        | IMPLEMENTADO · TESTADO LOCALMENTE · TESTADO NO CI (ver PR)  |
| `BrandLogo` azul/branco, favicon, ícones, Open Graph                                               | IMPLEMENTADO · TESTADO LOCALMENTE                           |
| Login `/entrar` (+ `/login`), textos exactos, mostrar/ocultar, "Manter sessão iniciada"            | IMPLEMENTADO · TESTADO LOCALMENTE (E2E)                     |
| Registo `/registar` (+ `/register`), Individual/Empresa, telemóvel +244 normalizado, consentimento | IMPLEMENTADO · TESTADO LOCALMENTE (unit + E2E)              |
| Vídeo de fundo optimizado (MP4 faststart, WebM, móvel, poster) e alternativas                      | IMPLEMENTADO · TESTADO LOCALMENTE (E2E reduced-motion)      |
| Dashboard do cliente (KPIs reais, Desempenho Semanal, IA, mensagens, plano, campanhas)             | IMPLEMENTADO · TESTADO LOCALMENTE                           |
| Sidebar branca, cabeçalho com pesquisa/saldo/notificações/organização, página Empresas             | IMPLEMENTADO · TESTADO LOCALMENTE                           |
| Administração com a mesma identidade (MFA obrigatório mantido)                                     | IMPLEMENTADO · TESTADO LOCALMENTE                           |
| Responsivo 360–1920 px sem scroll horizontal                                                       | IMPLEMENTADO · TESTADO LOCALMENTE (E2E, 7 larguras)         |
| Login com Google/Facebook                                                                          | PENDENTE — botões desactivados com motivo (não configurado) |
| Gerador de criativos IA                                                                            | PENDENTE — fornecedor não configurado (indicado no cartão)  |
| Ficheiros da demo (`ecosystem.demo.config.cjs`, `deploy/demo/*`), runbooks Meta/AppyPay            | IMPLEMENTADO                                                |
| Instalação em `demo.puro-marketing.com`                                                            | PENDENTE — sem acesso ao VPS; comandos em DEPLOY §12        |
| Meta: OAuth real, campanha `PM20-HOMOLOGACAO-…` em PAUSED                                          | PENDENTE (operador; HOMOLOGACAO-META §6)                    |
| AppyPay: sandbox e uma cobrança GPO autorizada                                                     | PENDENTE (operador; HOMOLOGACAO-APPYPAY §4)                 |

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

✅ Concluída. 42 achados (39 iniciais + 3 encontrados na 2.ª iteração; 6 críticos), **38 corrigidos** e 4 de severidade baixa aceites com mitigação documentada. Nenhum Crítico ou Alto em aberto.

- **FIN-3 (2.ª iteração):** política de devoluções configurável pela administração, aplicada pelo ledger (`CONSUME`/`REFUND`/`RELEASE` idempotentes, uma liquidação por reserva, bloqueios `FOR UPDATE`, auditoria), sem devolução antes de reconciliar o gasto externo (prazo de reporte + leitura final). Migração `20261202120000_refund_policy_settlements`. Corrigidos também FIN-4 (liquidação prematura), FIN-5 (campanha terminada em análise ficava presa) e FIN-6 (reconciliação de campanha pausada).
- **INF-2:** MySQL 8.4 LTS definido como versão recomendada para produção; compatibilidade 8.0 mantida (CI em matriz); plano de instalação/actualização na Hostinger/CloudPanel em DEPLOY §0 (sem acesso ao servidor).
- **Testes:** 109 unitários, 63 de integração (MySQL real), 14 E2E — todos a passar.

As restantes conclusões: As integrações foram confrontadas com a documentação oficial Meta e AppyPay (agora acessível). Dependências: 0 vulnerabilidades. CI com MySQL 8.0 e 8.4. Ver [AUDIT-REPORT.md](AUDIT-REPORT.md), [HOMOLOGACAO-META.md](HOMOLOGACAO-META.md), [HOMOLOGACAO-APPYPAY.md](HOMOLOGACAO-APPYPAY.md) e [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md).

## Requisitos da última reunião (2026-12-03)

✅ Implementados na branch `claude/requisitos-reuniao` (PR empilhado sobre o PR #2). Detalhe e rastreabilidade em
[REQUISITOS-ULTIMA-REUNIAO.md](REQUISITOS-ULTIMA-REUNIAO.md).

- Localização automática (Angola) e posicionamentos automáticos; segmentação manual removida do assistente.
- Associação automática de negócios "Outro" ao público mais próximo, guardados e reutilizados, com revisão humana quando incerta (`/admin/publicos/negocios`).
- "Desempenho dos Públicos" (`/admin/publicos/desempenho`), só leitura e só com métricas reais.
- Ecrã preparatório (plataforma + Página) e exactamente dois passos; promoção de publicações existentes (dados reais dependem da homologação).
- Uma autorização activa por plataforma e organização; tutorial interactivo com progresso guardado; 5 variáveis Meta.
- Migração `20261203120000_meeting_requirements` (3 tabelas novas, 1 coluna, CHECKs e triggers de imutabilidade).
- **Testes:** 136 unitários, 72 de integração, 17 E2E — todos a passar.

## Estado das integrações

| Integração                           | Estado                         | Diferença mock / sandbox / produção                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AppyPay (GPO/REF)                    | CONFIGURADA MAS NÃO VERIFICADA | FAKE (dev/test/demo, proibido em produção) testado ponta-a-ponta; cliente real **alinhado com a documentação oficial** (2026-12-02) e com testes de contrato; UMM desactivado (sem documentação); sandbox e produção exigem credenciais e homologação; produção exige `REAL_PAYMENTS_ENABLED=true` + `APPYPAY_ENV=production` |
| Meta Marketing API                   | CONFIGURADA MAS NÃO VERIFICADA | MOCK cria objectos `mock_*` sem rede (conta em USD, como na realidade: a Meta não suporta AOA); real cria em PAUSED só com `AD_PUBLICATION_ENABLED`; activa só com `META_PUBLICATION_ENABLED`                                                                                                                                 |
| Facebook Login for Business          | CONFIGURADA MAS NÃO VERIFICADA | em modo mock cria activos "DEMO" claramente marcados                                                                                                                                                                                                                                                                          |
| WhatsApp (destino click-to-WhatsApp) | TESTADA EM MOCK                | inbox Cloud API: NÃO DISPONÍVEL                                                                                                                                                                                                                                                                                               |
| Google Ads/YouTube, TikTok, LinkedIn | NÃO DISPONÍVEL                 | interface pronta, falha explícita                                                                                                                                                                                                                                                                                             |
| IA (texto/imagem/vídeo)              | NÃO DISPONÍVEL                 | sem fornecedor configurado                                                                                                                                                                                                                                                                                                    |
| E-mail SMTP                          | NÃO DISPONÍVEL (desligado)     | caixa de saída em memória em dev/test                                                                                                                                                                                                                                                                                         |
| Armazenamento S3                     | CONFIGURADA MAS NÃO VERIFICADA | local testado                                                                                                                                                                                                                                                                                                                 |

## Desbloqueios necessários (passos exactos)

1. **MySQL**: instalar/actualizar o VPS para **MySQL 8.4 LTS** segundo DEPLOY §0 (backup e ensaio antes; janela aprovada).
2. **AppyPay**: documentação v2.0 contratual + credenciais sandbox → `INTEGRATIONS-APPYPAY.md` (Homologação).
3. **Meta**: app, Business Verification, App Review, System User → `INTEGRATIONS-META.md`.
4. **Jurídico/fiscal**: validar a política de devoluções e os termos; ver checklist em `DEPLOY-HOSTINGER-CLOUDPANEL.md` §11 e `PRODUCTION-CHECKLIST.md`.

## Riscos conhecidos / próximos passos

- Campos e caminhos AppyPay assumidos a partir da convenção pública — confirmar antes de produção.
- Prisma 6 (suportado) → planear migração para Prisma 7 (driver adapters).
- Multiplataforma (campanha-pai/filhas) não implementada: MVP = um fornecedor por campanha (modelo `campaign_platforms` pronto).
- Recibos são internos não fiscais; faturação certificada AGT por integrar.
- Edição de alterações materiais pelo admin com reconfirmação do cliente: o admin pede alterações e o cliente reenvia (nova versão); ajustes técnicos não materiais de segmentação via templates versionados.
