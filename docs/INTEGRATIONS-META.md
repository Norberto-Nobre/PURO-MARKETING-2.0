# Integração Meta (Facebook, Instagram, WhatsApp como destino)

**Estado: CONFIGURADA MAS NÃO VERIFICADA.** O adapter real foi revisto contra a documentação oficial em developers.facebook.com (auditoria de 2026-12-02) e testado por contrato com a Graph API simulada. **Adapter MOCK: TESTADO EM MOCK** (integração + E2E). Nenhuma chamada real foi feita à Meta e nenhuma campanha foi publicada.

Versões, campos confirmados e por confirmar, configuração e roteiro: **[HOMOLOGACAO-META.md](HOMOLOGACAO-META.md)**.

## Pontos essenciais

- **O Kwanza (AOA) não é moeda suportada pelas contas de anúncios.** As contas da Puro Marketing terão outra moeda (ex. USD). O worker só publica com uma **cotação AOA/moeda registada e válida**. O orçamento vai em unidades da API com o _offset_ oficial (USD em cêntimos, JPY em unidades), arredondado para baixo; o gasto reportado volta para Kz arredondado para cima.
- **Versão:** `META_GRAPH_API_VERSION` é obrigatória (formato `vNN.N`) e não tem valor por defeito. Em 2026-12-02 a mais recente no changelog era a v26.0, e os exemplos oficiais já usavam v27.0.
- **Activos do cliente** (Página, Instagram profissional, WhatsApp) são autorizados por **Facebook Login for Business** (`config_id`), sem palavra-passe. O `state` é de uso único, a troca do código é feita no servidor e o token fica cifrado (AES-256-GCM).
- **Variáveis da conta Puro Marketing (validadas em `@pm2/config`, sem valores reais no Git):**
  - `META_BUSINESS_MANAGER_ID` — quando definido, a descoberta de contas consulta `{bm}/owned_ad_accounts` e `{bm}/client_ad_accounts` (sem duplicados) em vez de `me/adaccounts`. As contas continuam a ser atribuídas manualmente às organizações.
  - `META_AD_ACCOUNT_ID` — conta inicial apenas destacada em Admin → Contas de anúncios; nunca atribuída automaticamente.
  - `META_PAGE_ID` — Página oficial, só informativa; nunca substitui a Página escolhida pelo cliente.
  - `META_CAMPAIGN_DEFAULT_STATUS` — só aceita `PAUSED` (qualquer outro valor falha no arranque); aplicado à campanha, conjunto e anúncio criados.
  - `META_EXCHANGE_RATE_AOA_PER_USD` — recurso apenas sem cotação válida do Financeiro; cria cotação versionada de 24 h auditada.
- **Conta que financia:** as contas de anúncios da agência (uma por anunciante) são operadas pelo **System User** (`META_SYSTEM_USER_TOKEN`), com `appsecret_proof` em todas as chamadas.

## Flags de publicação

| Flag                                                            | Efeito                                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `AD_PUBLICATION_ENABLED=false` (defeito)                        | o worker não cria nada externo com o adapter real; o job fica em intervenção                                       |
| `AD_PUBLICATION_ENABLED=true`, `META_PUBLICATION_ENABLED=false` | cria campaign → adset → creative → ad **em PAUSED**; a campanha fica PAUSADA e a taxa não é cobrada                |
| ambas `true`                                                    | depois da revalidação final (aprovação da versão exacta, reserva, interruptor, conta, cotação), activa os objectos |

## Publicação e sincronização

- **Criação:** cada passo é persistido em `external_campaign_objects` (chave `META:<versionId>:<TIPO>`). Os nomes levam a etiqueta `[pm2-<versionId>]`, que permite reconciliar após timeouts sem duplicar objectos.
- **Click-to-WhatsApp** segue o guia oficial: `destination_type=WHATSAPP`, `promoted_object {page_id, whatsapp_phone_number}`, link `https://api.whatsapp.com/send` e CTA `WHATSAPP_MESSAGE` com `app_destination: WHATSAPP`.
- **Categorias especiais:** `special_ad_categories` inclui `CREDIT`, `HOUSING`, `EMPLOYMENT`, `FINANCIAL_PRODUCTS_SERVICES` e `ISSUES_ELECTIONS_POLITICS`, com `special_ad_category_country=["AO"]`.
- **Localização:** país `AO`, províncias resolvidas pela Targeting Search API, ou raio a partir das coordenadas do negócio.
- **Sincronização:** `effective_status`, `ad_review_feedback` e `issues_info`. Insights diários paginados e importados de forma idempotente. Guarda de orçamento com pausa preventiva a 95 % do orçamento de mídia.
- **Não implementado:** estimativa de alcance (mostrada como indisponível), programação por horário (indisponível), inbox WhatsApp Cloud API e recolha de leads (exigem permissões adicionais).

Métodos de pagamento das contas de anúncios são geridos no Gestor de Anúncios. A PM2.0 não guarda cartões.
