# Integração AppyPay API v2.0

**Estado: CONFIGURADA MAS NÃO VERIFICADA** (cliente real implementado e testado por contrato com `fetch` simulado). **Provedor FAKE: TESTADO EM MOCK** (integração MySQL + E2E).

A documentação oficial (appypay.co.ao, suporte-appypay.freshdesk.com) **não esteve acessível** a partir do ambiente de desenvolvimento (bloqueio de rede) e não houve credenciais sandbox. Nenhum pagamento real foi enviado. Antes da homologação é obrigatório confirmar cada ponto abaixo com a documentação contratual.

## Variáveis (nomes exactos)

`APPYPAY_ENV`, `APPYPAY_CLIENT_ID`, `APPYPAY_CLIENT_SECRET`, `APPYPAY_RESOURCE_PRODUCTION`, `APPYPAY_RESOURCE_SANDBOX`, `APPYPAY_BASE_URL`, `APPYPAY_SANDBOX_BASE_URL`, `APPYPAY_TOKEN_URL`, `APPYPAY_GPO_KEY`, `APPYPAY_REF_KEY`, `APPYPAY_UMM_KEY`, `APPYPAY_WEBHOOK_SECRET` + `REAL_PAYMENTS_ENABLED`, `PAYMENT_PROVIDER_MODE`.

Regras _fail closed_ (`packages/config`):

- `APPYPAY_ENV=production` só com `REAL_PAYMENTS_ENABLED=true` explícito (e vice-versa) — nunca há alternância automática.
- Configuração incompleta → provedor "não configurado": métodos de pagamento desaparecem da UI, nenhum pedido é feito.
- `PAYMENT_PROVIDER_MODE=fake` é recusado em produção/staging (o próprio construtor do FAKE recusa).

## Implementação (`packages/integrations/src/appypay`)

| Função         | Comportamento                                                                                                                                                                                              | A confirmar na documentação                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Token          | `POST APPYPAY_TOKEN_URL` form `grant_type=client_credentials, client_id, client_secret, resource`; cache até 60 s antes de `expires_in`; renovação partilhada por pedidos concorrentes; 401 invalida cache | URL, campos, duração                                                                                         |
| Criar cobrança | `POST {base}/v2.0/charges` JSON `{amount:"9485.00", currency:"AOA", description, merchantTransactionId, paymentMethod:<APPYPAY_*_KEY>, paymentInfo:{phoneNumber}}`                                         | caminho, nomes dos campos, formato de `amount`, limite de `merchantTransactionId` (geramos 15 alfanuméricos) |
| Consultar      | `GET {base}/v2.0/charges/{id}`                                                                                                                                                                             | caminho; se aceita `merchantTransactionId`                                                                   |
| Estados        | mapeamento tolerante (`Success/Paid/Completed` → SUCCEEDED, `Pending/Processing` → PENDING, `Failed/Rejected` → FAILED, `Expired`, `Cancelled`); **desconhecido = UNKNOWN, nunca credita**                 | valores exactos                                                                                              |
| REF            | lê `reference.entity/referenceNumber/dueDate`                                                                                                                                                              | estrutura e validade das referências                                                                         |
| Erros          | 5xx/timeout na criação = `TIMEOUT_UNKNOWN` (estado desconhecido, **sem repetição do create**); 429 = rate limit                                                                                            | códigos de erro                                                                                              |

O caminho das cobranças é parametrizável (`paths.charges`) para acomodar a documentação real sem alterar a lógica.

## Confirmação financeira

1. Webhook `POST /api/webhooks/appypay` (público, sem sessão/CSRF, corpo bruto até 64 KB, rate limit 120/min).
2. O corpo é **não confiável**: só extraímos `id`/`merchantTransactionId`, persistimos o evento deduplicado (`sha256` do corpo bruto) e respondemos 200.
3. Consulta servidor-servidor do estado oficial; validação de merchantTransactionId, ID da cobrança, moeda AOA, **valor exacto** e estado terminal.
4. Em transacção com lock da intenção: crédito idempotente no ledger (`payment:<id>`), recibo interno não fiscal, notificação, auditoria. Se for pagamento de campanha: reserva e passagem a "A aguardar aprovação".
5. Divergência → `MISMATCH` + alerta financeiro; nada é creditado. O Financeiro pode re-verificar (consulta oficial de novo).

Assinatura: **não foi implementado nenhum algoritmo de assinatura** com `APPYPAY_WEBHOOK_SECRET`, porque não está documentado. Se definido, é usado apenas como token secreto no URL do callback (`?token=…`), comparado em tempo constante — controlo próprio da PM2.0. Se a AppyPay documentar assinatura (HMAC, etc.), deve ser acrescentada em `verifyCallbackToken`.

Polling: o worker consulta intenções `PENDING/UNKNOWN` a cada 30 s com backoff exponencial por intenção (15 s → 1 h). Após expiração + 1 h sem resolução, alerta a equipa.

## Testes

- Contrato (fetch simulado): token/caching/concorrência, payload GPO, telefone obrigatório, método não activado, timeout, REF, 404, mapeamento de estados, webhook, token de callback.
- Integração MySQL (provedor FAKE): webhooks repetidos e concorrentes (1 crédito), replays com corpo diferente, valor errado → MISMATCH, fora de ordem (falha após sucesso não reverte), expiração, cancelamento → campanha volta a rascunho, timeout na criação → UNKNOWN sem 2.ª cobrança e polling reconcilia, idempotência de intenção, cobrança apenas do valor em falta.
- E2E: pagamento de campanha com GPO FAKE → webhook → reserva → aprovação.

## Configurar no portal AppyPay

- Callback/webhook: `https://SEU_DOMINIO/api/webhooks/appypay` (acrescente `?token=<APPYPAY_WEBHOOK_SECRET>` se usar o token).
- Activar GPO / REF / UMM conforme contrato e copiar as chaves dos métodos para `APPYPAY_GPO_KEY`/`REF`/`UMM`.
- O painel **Admin → Integrações** mostra o estado, métodos activos e o URL a configurar, sem revelar segredos.

## Homologação (passos)

1. Obter documentação contratual v2.0 e credenciais sandbox; preencher variáveis `*_SANDBOX_*` com `PAYMENT_PROVIDER_MODE=appypay`, `APPYPAY_ENV=sandbox`.
2. Ajustar caminhos/campos se diferirem e correr os testes de contrato com amostras reais sanitizadas.
3. Testar GPO e REF com os mocks oficiais de sandbox (telefones de teste da AppyPay — nunca de terceiros); UMM só se suportado.
4. Validar webhooks reais (repetição, ordem), expirações e reconciliação.
5. Só então: credenciais de produção, `APPYPAY_ENV=production`, `REAL_PAYMENTS_ENABLED=true`, primeiro pagamento real de valor mínimo com conta da Puro Marketing.
