# Integração Meta (Facebook, Instagram, WhatsApp como destino)

**Estado: CONFIGURADA MAS NÃO VERIFICADA** (adapter real implementado e testado por contrato com Graph API simulada). **Adapter MOCK: TESTADO EM MOCK** (integração + E2E). `developers.facebook.com` não esteve acessível a partir do ambiente de desenvolvimento e não houve credenciais; nenhuma chamada real foi feita à Meta.

## Variáveis

`META_SYSTEM_USER_TOKEN`, `FB_APP_ID`, `FB_APP_SECRET`, `FB_REDIRECT_URI`, `FB_CONFIG_ID`, `FRONTEND_URL`, `META_GRAPH_API_VERSION` (obrigatória, formato `vNN.N`, **sem valor por defeito** — fixe a versão actual suportada no momento da homologação), `AD_PUBLICATION_ENABLED`, `META_PUBLICATION_ENABLED`, `META_PROVIDER_MODE`.

| Flag                                                            | Efeito                                                                                 |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `AD_PUBLICATION_ENABLED=false` (defeito)                        | o worker não cria NADA externo com o adapter real → fila de intervenção                |
| `AD_PUBLICATION_ENABLED=true`, `META_PUBLICATION_ENABLED=false` | cria campaign/adset/creative/ad em `PAUSED`; campanha fica PAUSADA; taxa não é cobrada |
| ambas `true`                                                    | após revalidação final, activa os objectos                                             |

## Separação de responsabilidades

- **Activos do cliente** (Página, Instagram profissional, número WhatsApp) — autorizados pelo cliente via **Facebook Login for Business** (`config_id`), sem palavra-passe. O token do cliente é trocado no servidor, cifrado AES-256-GCM com AAD por conta, nunca devolvido ao frontend.
- **Conta que financia** — contas publicitárias da Puro Marketing (uma por anunciante), operadas pelo **System User** (`META_SYSTEM_USER_TOKEN`). O System User só acede a Páginas/IG partilhados com o Business Portfolio; o adapter valida esse acesso (leitura) antes de publicar.
- `appsecret_proof` é enviado em todas as chamadas quando `FB_APP_SECRET` está definido.

## OAuth (`/api/integrations/meta/connect` → `/callback`)

State aleatório de 256 bits, guardado como hash, uso único, expira em 10 min, ligado ao utilizador e organização que iniciaram; o callback exige a mesma sessão; erros redireccionam para `/app/contas?erro=…` sem detalhes técnicos. Leitura de `me`, `me/permissions` (permissões em falta mostradas ao cliente) e `me/accounts` (Páginas + IG).

## Publicação (`MetaAdsAdapter.publishPaused`)

Ordem: **campaign → ad set → (adimages | advideos) → adcreatives → ads**, todos `status=PAUSED`. Cada passo é persistido em `external_campaign_objects` (chave idempotente `META:<versionId>:<TIPO>`) antes do seguinte. Os nomes incluem `[pm2-<versionId>]`; após timeout, o adapter procura objectos com essa tag antes de criar (sem duplicados). POSTs não são repetidos às cegas; GETs têm retry com backoff+jitter. Erros classificados: rate limit (4, 17, 32, 613, 800xx), token (190), permissão (10, 2xx), transitório, validação (100).

Mapeamento de objectivos (confirmar na versão fixada): Mensagens → `OUTCOME_ENGAGEMENT` + `destination_type=WHATSAPP` + `CONVERSATIONS`; Visitas → `OUTCOME_TRAFFIC`/`LINK_CLICKS`; Notoriedade → `OUTCOME_AWARENESS`/`REACH`; Clientes → `OUTCOME_LEADS`; Vender → `OUTCOME_SALES`; Vídeo → `THRUPLAY`; App → `OUTCOME_APP_PROMOTION`. `special_ad_categories` para habitação/emprego/crédito/política. Orçamento total (`lifetime_budget`) em unidades mínimas da moeda da conta (conversão AOA por cotação registada e válida; arredondamento para baixo). Localização: país `AO`, província resolvida pela **Targeting Search API** (`type=adgeolocation`) — nunca IDs inventados — ou raio a partir das coordenadas. Estimativa de alcance: **indisponível** até validação para a conta (não é fabricada).

Sincronização: `effective_status`, `ad_review_feedback`, `issues_info` e Insights diários (`spend, impressions, reach, clicks, actions`), importação idempotente por data/objecto/janela. Guarda de orçamento: pausa preventiva a 95 % do orçamento de mídia.

WhatsApp: _click-to-WhatsApp_ (publicidade) é suportado como destino. Inbox real requer WhatsApp Cloud API, opt-in e aprovações adicionais — **não implementado** (página informa).

## Configuração passo a passo

1. **Meta Business Portfolio** da Puro Marketing verificado (Business Verification).
2. **App** em developers.facebook.com (tipo Business). Produtos: Facebook Login for Business, Marketing API.
3. **Facebook Login for Business → Configurations**: criar configuração com as permissões mínimas e copiar o `config_id` para `FB_CONFIG_ID`. URI de redirecionamento OAuth válido: `https://SEU_DOMINIO/api/integrations/meta/callback` (= `FB_REDIRECT_URI`).
4. **App Review / Acesso avançado** (registar o escopo de cada permissão):
   - Cliente: `pages_show_list`, `pages_read_engagement`, `business_management` (obrigatórias no código); opcionais `instagram_basic`, `whatsapp_business_management`, `leads_retrieval` (leads), `pages_manage_ads` (se o cliente gerir anúncios da Página).
   - System User: `ads_management`, `ads_read`, `business_management`.
5. **System User** (Business Settings → Users → System users): papel Admin ou Employee; atribuir as **contas publicitárias** de cada anunciante e as **Páginas/IG partilhados** pelos clientes; gerar token sem expiração com as permissões acima → `META_SYSTEM_USER_TOKEN`.
6. Definir `META_GRAPH_API_VERSION`, `META_PROVIDER_MODE=real`, manter `AD_PUBLICATION_ENABLED=false`.
7. **Testes de leitura**: Admin → Contas publicitárias → _Importar contas Meta_ (lê `client_ad_accounts`/`me/adaccounts`). Verificar moeda, fuso, estado. Mapear cada organização.
8. Ligação de um cliente de teste (Página da própria Puro Marketing), verificar activos e permissões.
9. Ensaio controlado com `AD_PUBLICATION_ENABLED=true`, `META_PUBLICATION_ENABLED=false` numa conta de teste: confirmar objectos criados em PAUSED; apagar manualmente.
10. Só com autorização explícita: `META_PUBLICATION_ENABLED=true`.

Métodos de pagamento das contas publicitárias são configurados no Gestor de Anúncios; a PM2.0 não guarda cartões nem usa endpoints para os cadastrar.
