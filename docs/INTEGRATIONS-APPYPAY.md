# Integração AppyPay API v2.0

**Estado: CONFIGURADA MAS NÃO VERIFICADA.** Desde a auditoria de 2026-12-02 o cliente está alinhado com a documentação oficial publicada em suporte-appypay.freshdesk.com; falta a homologação em sandbox com credenciais reais. **Provedor FAKE: TESTADO EM MOCK** (integração MySQL + E2E). Nenhum pagamento real foi enviado.

Citações, itens por confirmar e roteiro de testes: **[HOMOLOGACAO-APPYPAY.md](HOMOLOGACAO-APPYPAY.md)**.

## Variáveis (nomes exactos)

`APPYPAY_ENV`, `APPYPAY_CLIENT_ID`, `APPYPAY_CLIENT_SECRET`, `APPYPAY_RESOURCE_PRODUCTION`, `APPYPAY_RESOURCE_SANDBOX`, `APPYPAY_BASE_URL`, `APPYPAY_SANDBOX_BASE_URL`, `APPYPAY_TOKEN_URL`, `APPYPAY_GPO_KEY`, `APPYPAY_REF_KEY`, `APPYPAY_UMM_KEY`, `APPYPAY_WEBHOOK_SECRET`, `REAL_PAYMENTS_ENABLED`, `PAYMENT_PROVIDER_MODE`.

Valores documentados (não secretos): token sandbox `https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token`; produção `https://login.microsoftonline.com/appypay.co.ao/oauth2/token`; API sandbox `https://gwy-api-tst.appypay.co.ao`; produção `https://gwy-api.appypay.co.ao`. As chaves dos métodos têm o formato `GPO_<api_key>` e `REF_<api_key>`.

Regras _fail closed_ (`packages/config`):

- `APPYPAY_ENV=production` só com `REAL_PAYMENTS_ENABLED=true` explícito (e vice-versa); nunca há alternância automática.
- Configuração incompleta → provedor "não configurado": os métodos desaparecem da interface e nenhum pedido é feito.
- `PAYMENT_PROVIDER_MODE=fake` é recusado em produção e staging.
- **UMM desactivado:** não há documentação de cobrança publicada.

## Fluxo

1. **Intenção** (`payment_intents`): `merchantTransactionId` de 15 alfanuméricos, chave idempotente por organização. Para REF, a referência de 9 dígitos e a validade (72 h) são gravadas antes do envio.
2. **Cobrança** (`POST /v2.0/charges`, fora de transacção). A resposta `code 101` significa "aceite", não pago, e a intenção fica pendente. Timeout, 5xx ou 409 deixam o estado desconhecido: **nunca se cria outra cobrança**.
3. **Webhook** `POST /api/webhooks/appypay`. É público, sem sessão nem CSRF, aceita até 64 KB e responde sempre 200. O corpo é **não confiável**: guardamos o evento (deduplicado), usamos só `id`/`merchantTransactionId` e confirmamos com `GET /v2.0/charges/{id}`.
4. **Crédito**, dentro de uma transacção com lock: exige `successful=true` e `code 100`, o `merchantTransactionId` igual, o **valor exacto** e moeda AOA. Escreve um lançamento idempotente (`payment:<id>`), um recibo interno e auditoria. Num pagamento de campanha, faz a reserva e a campanha passa a "A aguardar aprovação". Qualquer divergência leva a `MISMATCH`, alerta o Financeiro e não credita.
5. **Polling** (worker, a cada 30 s com backoff): consulta apenas intenções com `id`. As que não têm `id` esperam pelo webhook e, ao fim de 2 h, a equipa recebe alerta para reconciliar no portal.

Não é aplicado nenhum algoritmo de assinatura não documentado. `APPYPAY_WEBHOOK_SECRET`, se definido, é só um token secreto no URL do callback, comparado em tempo constante. Exclua essa rota dos logs de acesso do NGINX (PRODUCTION-CHECKLIST, secção C).

## Testes

- **Contrato** (`packages/integrations/src/appypay.test.ts`): payloads dos exemplos oficiais (GPO, REF, 101/100), validações, timeout/5xx/409, consulta só por id, UMM desactivado, descrição sanitizada.
- **Integração MySQL** (`tests/integration/payments.int.test.ts`):
  - webhooks repetidos e concorrentes dão um único crédito;
  - valor errado → `MISMATCH`;
  - pedidos fora de ordem e expiração tratados;
  - timeout na criação: sem consulta não documentada, o webhook concilia e um webhook forjado com o id de outra cobrança é recusado;
  - REF com referência persistida;
  - campanha cobra só o valor em falta.
- **E2E:** carregamento e pagamento de campanha com o provedor FAKE.

## Configurar no portal

Portal (sandbox `https://app-tst.appypay.co.ao`, produção `https://app.appypay.co.ao`) → **Aplicações** → aplicação GPO ou REF → separador **Programador** → **Habilitar webhook** → URL `https://DOMINIO/api/webhooks/appypay` (com `?token=…` se usar o token) e método `POST`. O painel Admin → Integrações mostra o estado, os métodos activos e o URL, sem revelar segredos.
