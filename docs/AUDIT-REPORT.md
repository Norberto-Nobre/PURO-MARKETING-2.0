# Relatório de auditoria técnica e funcional — PM2.0

- **Data:** 2026-12-02
- **Base auditada:** `main` @ `23f3a53` (merge do PR #1); correcções na branch `claude/beautiful-cerf-ag428d` ([PR #2](https://github.com/Norberto-Nobre/PURO-MARKETING-2.0/pull/2)).
- **Actualização (2026-12-02, 2.ª iteração):** FIN-3 implementado (política de devoluções configurável), INF-2 resolvido no código e na documentação; 3 achados novos encontrados durante a implementação (FIN-4 a FIN-6), todos corrigidos.
- **Âmbito:** código (segurança, lógica financeira, isolamento, desempenho, duplicação), integrações (comparadas com a documentação oficial Meta e AppyPay, lida nesta data), dependências, compatibilidade MySQL 8.0/8.4, infraestrutura e testes funcionais por perfil.
- **Limites:** sem credenciais reais, sem acesso ao VPS, sem pagamentos reais e sem publicação de campanhas. Tudo o que depende disso está marcado como pendente.

Severidade: **Crítico** (perda financeira, falha de produção ou violação de regra inegociável) · **Alto** · **Médio** · **Baixo**.

> **Actualização 2026-12-03 — requisitos da última reunião:** implementados na branch `claude/requisitos-reuniao`
> sem alterar ledger, carteiras, FIN-3, reconciliação, AppyPay, webhooks, aprovação, isolamento, permissões, MFA,
> auditoria, filas ou deploy. Novas superfícies revistas: biblioteca global de negócios associados (só rótulos, sem
> dados de clientes; revisão restrita a `audience.manage`, auditada, histórico imutável por triggers); leitura de
> publicações limitada às Páginas autorizadas da própria organização (verificado em teste); progresso do tutorial
> por utilizador+organização; `META_CAMPAIGN_DEFAULT_STATUS` só aceita `PAUSED`; a taxa de câmbio da configuração
> nunca prevalece sobre cotações registadas nem altera reservas. Ver [REQUISITOS-ULTIMA-REUNIAO.md](REQUISITOS-ULTIMA-REUNIAO.md).

## 1. Resumo

|                                                   | Crítico | Alto | Médio | Baixo | Total  |
| ------------------------------------------------- | ------- | ---- | ----- | ----- | ------ |
| Encontrados (39 iniciais + 3 na 2.ª iteração)     | 6       | 6    | 19    | 11    | **42** |
| Corrigidos                                        | 6       | 6    | 19    | 7     | **38** |
| Aceites com mitigação documentada (não bloqueiam) | –       | –    | –     | 4     | **4**  |

Nenhum achado Crítico ou Alto permanece aberto. O que falta para produção são acções externas (homologações AppyPay e Meta, actualização do MySQL no VPS, validações jurídicas/fiscais) — secção 6.

Depois das correcções: `npm audit` → **0 vulnerabilidades**; testes **109 unitários + 63 de integração (MySQL real) + 14 E2E (stack completa)**, todos a passar; CI com matriz **MySQL 8.0 e 8.4**.

## 2. Achados e correcções

### 2.1 Integração AppyPay (comparada com suporte-appypay.freshdesk.com)

| ID   | Sev.        | Achado                                                                                                                                                                                                                    | Estado                                                                                                                                 |
| ---- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| AP-1 | **Crítico** | `responseStatus.status = "Success"` também significa **"aceite para processamento" (code 101)**. O normalizador tratava `"Success"` como pago: uma consulta durante o processamento podia **creditar antes do pagamento** | ✅ Corrigido: só `successful=true` **e** `code=100` é pago; 101 → pendente; `"Success"` sem código → desconhecido (nunca credita)      |
| AP-2 | **Crítico** | REF exige `paymentInfo.referenceNumber` (gerado pelo comerciante) e `dueDate`; não eram enviados → todas as cobranças por referência falhariam                                                                            | ✅ Referência de 9 dígitos gerada e persistida antes do envio (única na BD), `dueDate` = validade                                      |
| AP-3 | Alto        | `amount` enviado como string `"9485.00"`; a documentação define **number**                                                                                                                                                | ✅ Corrigido                                                                                                                           |
| AP-4 | Alto        | Reconciliação de cobranças sem id consultava `GET /charges/{merchantTransactionId}`, que **não está documentado**                                                                                                         | ✅ Removido: aguarda o webhook (traz `id` + `merchantTransactionId`, verificados contra a consulta oficial) e alerta a equipa após 2 h |
| AP-5 | Médio       | UMM (Unitel Money) anunciado na interface sem documentação de cobrança                                                                                                                                                    | ✅ Desactivado até haver documentação/homologação                                                                                      |
| AP-6 | Médio       | HTTP 409 (merchantTransactionId repetido) tratado como falha definitiva                                                                                                                                                   | ✅ Estado desconhecido, sem nova cobrança                                                                                              |
| AP-7 | Baixo       | `description` com caracteres especiais (proibidos pela doc.)                                                                                                                                                              | ✅ Sanitizada                                                                                                                          |

### 2.2 Integração Meta (comparada com developers.facebook.com)

| ID   | Sev.        | Achado                                                                                                                                                                         | Estado                                                                                                                                              |
| ---- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| MT-1 | **Crítico** | **AOA não é moeda suportada pelas contas de anúncios.** O código assumia contas em AOA e _offset_ 100 para todas as moedas (orçamento e gasto errados ×100 em moedas como JPY) | ✅ Conversão obrigatória com cotação auditada; _offsets_ oficiais por moeda; moeda não suportada bloqueia a validação; mock e testes passaram a USD |
| MT-2 | Alto        | Criativo de vídeo sem miniatura (`image_url`), presente no exemplo oficial de `video_data`                                                                                     | ✅ Miniatura obtida do vídeo (campo a confirmar na homologação)                                                                                     |
| MT-3 | Médio       | `CREDIT` mapeado para `FINANCIAL_PRODUCTS_SERVICES` (existe `CREDIT` próprio); faltava `special_ad_category_country`                                                           | ✅ Corrigido (`["AO"]` quando há categoria especial)                                                                                                |
| MT-4 | Médio       | Click-to-WhatsApp: link com telefone (o guia usa `https://api.whatsapp.com/send`) e `promoted_object` sem `whatsapp_phone_number`                                              | ✅ Corrigido conforme o guia                                                                                                                        |
| MT-5 | Médio       | Insights e listagem de contas sem paginação (dados truncados)                                                                                                                  | ✅ Paginação por cursor com limite de segurança                                                                                                     |
| MT-6 | Baixo       | Versão Graph sem orientação actualizada (v26.0 actual; v24.0 da Marketing API expirada)                                                                                        | ✅ Documentado em HOMOLOGACAO-META.md                                                                                                               |

### 2.3 Segurança

| ID     | Sev.        | Achado                                                                                                                                                                                            | Estado                                                                                                               |
| ------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| SEC-1  | **Crítico** | **Rotação de `TOKEN_ENCRYPTION_KEY` inoperacional:** a versão da chave era fixa (`v2`); após rodar, os tokens antigos deixavam de decifrar                                                        | ✅ Id por impressão digital da chave; formato antigo legível; teste de rotação real                                  |
| SEC-2  | **Crítico** | Dependências: `vitest`/`tinypool` (crítico, dev), `zod <4.6.6` (alto, **validação de pedidos em produção**), `postcss` dentro do Next (alto, build), `effect`/`deepmerge-ts` no Prisma CLI (alto) | ✅ vitest 4.1.12, zod 4.6.7, overrides postcss 8.5.34 / effect 3.22.6 / deepmerge-ts 8.0.2 → **0 vulnerabilidades**  |
| SEC-3  | Médio       | Código TOTP reutilizável dentro da janela de 90 s (replay)                                                                                                                                        | ✅ Passo consumido de forma atómica                                                                                  |
| SEC-4  | Médio       | MFA da administração válido durante toda a sessão de 30 dias                                                                                                                                      | ✅ Reconfirmação a cada 12 h                                                                                         |
| SEC-5  | Médio       | Upload até 500 MB mantido em memória (risco de esgotar RAM no KVM 2)                                                                                                                              | ✅ Limite rígido = `STORAGE_MAX_UPLOAD_MB` (100 MB). Residual: ficheiro em memória durante a validação — documentado |
| SEC-6  | Médio       | Membros de organização **suspensa** podiam criar/alterar dados                                                                                                                                    | ✅ Organização suspensa só em leitura                                                                                |
| SEC-7  | Baixo       | Links de reposição de palavra-passe anteriores continuavam válidos                                                                                                                                | ✅ Só o mais recente é válido                                                                                        |
| SEC-8  | Baixo       | O token opcional do webhook na query string fica nos logs de acesso                                                                                                                               | 📄 Documentado: `access_log off` para essa rota no NGINX                                                             |
| SEC-9  | Baixo       | CSP do Next com `'unsafe-inline'` em scripts                                                                                                                                                      | 📄 Aceite (sem nonces nesta fase); restantes cabeçalhos restritivos                                                  |
| SEC-10 | Baixo       | Bloqueio por tentativas falhadas permite bloquear temporariamente a conta de outro utilizador                                                                                                     | 📄 Aceite (15 min) com limite de pedidos por IP                                                                      |

### 2.4 Regras financeiras

| ID    | Sev.  | Achado                                                                                                                                                                                                                 | Estado                                                                                  |
| ----- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| FIN-1 | Médio | Número do recibo `count()+1`: confirmações concorrentes podiam colidir e **abortar a confirmação**                                                                                                                     | ✅ Número determinístico por intenção                                                   |
| FIN-2 | Médio | Aprovação/publicação com data de início ultrapassada encurtava a campanha **em silêncio** (violava "nunca deslocar datas")                                                                                             | ✅ Aprovação recusada e publicação em intervenção; pedido de novas datas ao cliente     |
| FIN-3 | Alto  | Taxa PM2.0 retida quando a plataforma rejeita depois da activação (sem política de devoluções)                                                                                                                         | ✅ **Política de devoluções configurável** implementada (secção 2.4.1)                  |
| FIN-4 | Alto  | Liquidação final executada **no momento** em que a campanha terminava, com as métricas já importadas: gasto reportado mais tarde pela plataforma ficava por cobrar e o remanescente era devolvido antes de reconciliar | ✅ Liquidação adiada pelo prazo de reporte + leitura final obrigatória do gasto externo |
| FIN-5 | Médio | Campanha que terminava ainda em análise externa ou agendada (ou era rejeitada enquanto pausada) não mudava de estado: a sincronização falhava e a reserva ficava presa                                                 | ✅ Transições `EM_ANALISE_EXTERNA/AGENDADA → CONCLUIDA` e `PAUSADA → REJEITADA_EXTERNA` |
| FIN-6 | Médio | "Reconciliar orçamento" da administração libertava a reserva de campanhas **pausadas** (que podiam ser retomadas) sem leitura final do gasto                                                                           | ✅ Só campanhas terminadas; mesmas regras do worker; pausada tem de ser cancelada       |
| —     | —     | Verificados sem defeitos: dupla entrada equilibrada, sem double spend concorrente, idempotência de créditos, libertação em rejeição/cancelamento, reconciliação final, ajustes com 4 olhos, ledger imutável (triggers) | ✅ Cobertos por testes de integração                                                    |

#### 2.4.1 Política de devoluções (FIN-3)

Implementada em `packages/contracts/src/settlement.ts` (cálculo puro) e `packages/domain/src/settlement.ts` + `sync.ts` (aplicação no ledger). Configurável em **Admin → Financeiro → Política de devoluções** (permissão `finance.fees.manage`, MFA, justificação obrigatória, auditada com valores antes/depois).

| Cenário                                    | Política proposta (pré-definida)                           | Momento da devolução                                 |
| ------------------------------------------ | ---------------------------------------------------------- | ---------------------------------------------------- |
| Rejeitada antes de iniciar a veiculação    | Devolução integral (investimento + taxa + imposto)         | Imediata (interna) / após reconciliação (plataforma) |
| Cancelada antes da publicação              | Devolução integral                                         | Imediata                                             |
| Falha técnica da PM2.0 antes da veiculação | Devolução integral (só admin; exige evidência de falha)    | Após pausa e reconciliação                           |
| Cancelada depois de iniciar                | Mídia não consumida devolvida; taxa proporcional à entrega | Após pausa e reconciliação                           |
| Concluída normalmente                      | Mídia reconciliada, sobra devolvida; taxa contratada       | Após o prazo de reporte e leitura final              |
| Período terminado sem veiculação           | Devolução integral                                         | Após o prazo de reporte e leitura final              |

Regras:

- **Nunca há devolução antes de reconciliar o gasto externo:** campanhas com objectos na plataforma ficam com liquidação PENDENTE até `settleAfter` (prazo de reporte configurável, 24 h por omissão, mínimo 1 h); nesse momento o worker confirma que não há veiculação (senão reenvia a pausa e adia), importa as métricas finais e converte o gasto com a cotação da campanha. Qualquer falha deixa a liquidação pendente, sem movimentos, e alerta a administração à 5.ª tentativa.
- **Ledger:** movimentos `CONSUME` (mídia/taxa em falta), `REFUND` (novo: devolve taxa/imposto já cobrados — débito de `FEE_REVENUE`/`TAX_PAYABLE`, crédito de `CLIENT_AVAILABLE`) e `RELEASE` (remanescente), cada um com chave de idempotência própria; validação de que a reserva fica totalmente liquidada e de que o resultado coincide com o cálculo.
- **Protecção contra duplicação:** uma liquidação por reserva (`UNIQUE`), `SELECT … FOR UPDATE` na liquidação e na reserva, estado `SETTLED` final, CHECK na BD `refunded_minor ≤ consumed_minor`; testado com execuções concorrentes.
- **Condições contratadas:** a política em vigor no pagamento fica congelada na reserva (`reservations.refund_policy`); alterações posteriores só afectam novas reservas.
- **A favor do cliente:** arredondamentos por defeito nas cobranças proporcionais; gasto acima do orçamento nunca é cobrado (registado como `overspend` e alertado).
- **Auditoria:** `campaign.settled` com cenário, política aplicada, gasto, cobranças e devoluções; notificação ao cliente com o valor devolvido.
- **Testes:** 18 unitários (cenários, invariantes por varrimento, arredondamento, validação) e 15 de integração (os seis cenários, prazo, falha de leitura, concorrência, política congelada, limites na BD, API com permissões).

### 2.5 Funcionalidades incompletas, botões sem efeito e dados fictícios

| ID    | Sev.  | Achado                                                                                                                                                                                                             | Estado                                                                           |
| ----- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| FUN-1 | Médio | "Horário comercial" seleccionável mas **nunca aplicado** na publicação                                                                                                                                             | ✅ Indisponível na interface e recusado pelo servidor até haver `adset_schedule` |
| FUN-2 | Médio | Notificações por e-mail **nunca enviadas** (ficavam sempre `NOT_SENT`)                                                                                                                                             | ✅ Job no worker (só com `EMAIL_DELIVERY_ENABLED`; testes sem envio)             |
| FUN-3 | Médio | Botão "Pagar e enviar" activo com orçamento desactualizado (o servidor recusava com "o valor mudou")                                                                                                               | ✅ Botão só activo com orçamento correspondente aos valores actuais              |
| FUN-4 | Médio | Envio não esperava pelo autosave em curso; guardares concorrentes podiam criar **rascunhos duplicados**                                                                                                            | ✅ Fila de gravação sequencial                                                   |
| FUN-5 | Baixo | Plano "Essencial (ilustrativo)" criado também em produção                                                                                                                                                          | ✅ Só em development/test/demo                                                   |
| —     | —     | Verificado: dados de demonstração sempre identificados (MOCK/DEMO/ilustrativo); funções indisponíveis (IA, leads, inbox, publicação de post existente, Google/TikTok/LinkedIn) mostram o motivo, sem botões mortos | ✅ E2E: todas as páginas sem erros e sem botões sem nome                         |

### 2.6 Infraestrutura

| ID    | Sev.        | Achado                                                                                                                           | Estado                                                                                                                                                              |
| ----- | ----------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| INF-1 | **Crítico** | `ecosystem.config.cjs` apontava para `apps/web/node_modules/next`, que **não existe** com workspaces → `pm2-web` falharia no VPS | ✅ Resolvido com `require.resolve`; ensaio PM2 real em `NODE_ENV=production`: 3 processos online, `/api/ready` ok, Swagger desligado                                |
| INF-2 | Alto        | **MySQL 8.0 atingiu o fim de vida (abril de 2026)**; o servidor previsto usa 8.0                                                 | ✅ **MySQL 8.4 LTS definido como versão recomendada**; 8.0 mantida compatível (CI); guia de actualização no VPS em DEPLOY (execução no servidor fica para a equipa) |
| INF-3 | Médio       | CI testava apenas MySQL 8.4                                                                                                      | ✅ Matriz 8.0 + 8.4                                                                                                                                                 |
| INF-4 | Baixo       | PM2 em modo _cluster_ implícito; worker não fechava os `Worker` do BullMQ no encerramento                                        | ✅ `exec_mode: fork`; encerramento ordenado                                                                                                                         |

### 2.7 Desempenho e qualidade de código

| ID     | Sev.  | Achado                                                                                                                                                                 | Estado                                                                                             |
| ------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| PERF-1 | Médio | Índices em falta (`payment_intents.campaign_id`, lista de campanhas por organização/data, notificações por organização/audiência/estado de e-mail)                     | ✅ Migration aditiva                                                                               |
| PERF-2 | Baixo | Reconciliação de carteiras faz uma consulta por organização                                                                                                            | 📄 Aceite para o volume do MVP                                                                     |
| QA-2   | Baixo | `dump.rdb` (snapshot do Redis local, só metadados de filas BullMQ de desenvolvimento/teste, sem segredos nem dados pessoais) versionado por engano no commit `196bb86` | ✅ Removido do repositório e ignorado; permanece no histórico partilhado (sem reescrita do `main`) |
| QA-1   | Baixo | `serializeIntent` importado entre controladores; armazenamento instanciado por pedido no admin; re-export desnecessário                                                | ✅ Módulo comum e injecção                                                                         |

## 3. Isolamento entre clientes

Verificado por testes automáticos (API e E2E): todas as rotas de cliente exigem membership activa verificada no servidor; o cabeçalho `x-org-id` forçado devolve 403; campanhas, criativos e carteira de outra organização devolvem 404/403; ficheiros servidos só a membros. Achado único: **SEC-6** (organização suspensa), corrigido.

## 4. Compatibilidade MySQL 8.0 vs 8.4

| Funcionalidade usada                         | 8.0                                 | 8.4                                             | Nota                                                                                                                   |
| -------------------------------------------- | ----------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CHECK` constraints                          | ≥ 8.0.16 ✅                         | ✅                                              |                                                                                                                        |
| Triggers `BEGIN…END` (imutabilidade)         | ✅                                  | ✅                                              | com binlog activo exige `log_bin_trust_function_creators=1` ou migração com utilizador administrativo (igual nas duas) |
| `SET PERSIST`                                | ✅                                  | ✅                                              |                                                                                                                        |
| `JSON_EXTRACT`/`JSON_UNQUOTE`                | ✅                                  | ✅                                              |                                                                                                                        |
| `SELECT … FOR UPDATE`                        | ✅                                  | ✅                                              |                                                                                                                        |
| `DATETIME(3)`, `utf8mb4_unicode_ci`          | ✅                                  | ✅                                              |                                                                                                                        |
| Autenticação                                 | `caching_sha2_password` por omissão | `mysql_native_password` desactivado por omissão | o Prisma usa `caching_sha2_password`: sem impacto                                                                      |
| `mysqldump --set-gtid-purged=OFF --triggers` | ✅                                  | ✅                                              | restauro testado                                                                                                       |

| FK só para chaves primárias/únicas (`restrict_fk_on_non_standard_key`) | n/a | ON por omissão | todas as FK do schema referem PK/UNIQUE: sem impacto |

Execução: local em **8.0.46** (todos os testes); CI em **8.0 e 8.4** (incluindo a migração `20261202120000_refund_policy_settlements`).

**Decisão (INF-2):** MySQL **8.4 LTS** é a versão recomendada para produção; 8.0 continua suportada pelo código enquanto o VPS não for actualizado, mas está em fim de vida e não deve ser a versão final. MariaDB não é suportada.

## 5. Auditoria funcional por perfil (E2E na stack completa)

| Perfil              | Verificado                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Cliente novo        | registo, confirmação de e-mail, orientação para o perfil, assistente bloqueado sem perfil, páginas sem erros                  |
| Cliente com saldo   | carregamento GPO (FAKE) → webhook → crédito e recibo; campanha paga **só com saldo** (sem nova cobrança); notificações        |
| Cliente sem saldo   | cobrança só do valor em falta, pendente até confirmação, reserva, aprovação e publicação (mock)                               |
| Gestor de tráfego   | pede alterações com motivo; **sem** acesso ao financeiro e aos utilizadores                                                   |
| Cliente (reenvio)   | vê o motivo, corrige, reenvia; reserva antiga libertada e nova criada (sem dupla reserva)                                     |
| Financeiro          | cotação, ajuste auditado, reconciliação sem divergências, política de devoluções alterada e reposta; **sem** botão de aprovar |
| Super administrador | 11 páginas de administração sem erros; regra "uma conta por anunciante"; aprovação → worker → em análise externa; auditoria   |
| Sem permissões      | `/admin` recusado na interface; API 403                                                                                       |
| Transversal         | 2 passos, orçamento 10.907,75 Kz, responsivo 360/390/768/1440 sem scroll horizontal, menu móvel, isolamento                   |

## 6. Dependências externas pendentes

1. **AppyPay:** credenciais sandbox, homologação dos casos A1–A10 e confirmação dos itens não documentados (UMM, códigos de falha, fuso de `dueDate`, regras da referência) — ver [HOMOLOGACAO-APPYPAY.md](HOMOLOGACAO-APPYPAY.md).
2. **Meta:** app _Business_, Business Verification, App Review/Advanced Access, System User com contas e activos, versão fixada, testes M1–M9 em PAUSED — ver [HOMOLOGACAO-META.md](HOMOLOGACAO-META.md).
3. **Comercial/jurídico/fiscal:** regra de taxas comercial, validação jurídica da política de devoluções implementada (FIN-3) e da sua inclusão nos termos, privacidade (Lei 22/11), IVA, faturação certificada AGT.
4. **Infraestrutura:** instalar ou actualizar o MySQL do VPS para 8.4 LTS (plano em [DEPLOY-HOSTINGER-CLOUDPANEL.md](DEPLOY-HOSTINGER-CLOUDPANEL.md)), SMTP, domínio/SSL, backups externos — ver [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md).
