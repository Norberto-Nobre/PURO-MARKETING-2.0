# Checklist de passagem a produção — PM2.0

Nada desta lista foi executado no VPS real (sem autorização de acesso). Cada item tem um responsável e uma evidência a guardar. **A ordem importa:** publicação e pagamentos reais só no fim, com autorização explícita.

## A. Decisões e validações externas

- [ ] **Jurídico:** termos e política de privacidade definitivos (Lei n.º 22/11, APD); regime da carteira pré-paga (não é conta bancária, sem transferências); publicidade regulada (saúde, imobiliário, financeiro).
- [ ] **Fiscal:** IVA sobre a taxa de serviço (`taxBps`/`taxBase` reais); faturação certificada AGT (os recibos actuais são internos e não fiscais).
- [ ] **Comercial:** regra de taxas publicada pelo Financeiro (Admin → Financeiro → Regras de taxas; regras ilustrativas são recusadas em produção); planos e créditos de IA.
- [x] **Política de devoluções (FIN-3) implementada** e configurável em Admin → Financeiro (proposta pré-definida: devolução integral antes da veiculação; taxa proporcional se cancelada depois de iniciar; taxa contratada se concluída; devolução só após reconciliar o gasto externo).
- [ ] **Jurídico/comercial:** validar a política de devoluções proposta (ou ajustá-la na administração **antes** do primeiro pagamento real, porque cada reserva congela a política em vigor) e reflecti-la nos termos de serviço; confirmar o prazo de reporte (`settlementDelayHours`, 24 h por omissão).

## B. Servidor (Hostinger VPS KVM 2 · Ubuntu 24.04 · CloudPanel)

- [ ] Inventário sem alterações: `nproc`, `free -h`, `df -h`, versões de Node/MySQL/Redis, portas 3000/4000 livres, sites existentes (ver DEPLOY §0).
- [ ] **MySQL 8.4 LTS (versão recomendada, INF-2):** confirmar o motor (MySQL, não MariaDB) e a versão. Servidor novo → instalar 8.4 se o CloudPanel o oferecer. Servidor com 8.0 (fim de vida em abril de 2026) → executar o plano de actualização de DEPLOY §0 (backup, ensaio isolado com `restore-test.sh`, janela, verificação). Enquanto não for actualizado, 8.0 é compatível (CI testa 8.0 e 8.4), mas não é a configuração final.
- [ ] Utilizador MySQL criado com o plugin por omissão (`caching_sha2_password`); não reactivar `mysql_native_password` em 8.4.
- [ ] Base `pm2_prod` + utilizador dedicado com privilégios mínimos (incluindo `TRIGGER`), sem acesso remoto; triggers com `log_bin_trust_function_creators=1` **ou** migrações com utilizador administrativo (decisão do DBA, registada).
- [ ] **Redis** local: `bind 127.0.0.1`, `requirepass`, `maxmemory-policy noeviction` (exigido pelo BullMQ).
- [ ] **Node 22 LTS** e PM2 no utilizador do site; `pm2 startup` + `pm2 save`; `pm2-logrotate`.
- [ ] Ficheiro `~/pm2.env` com `chmod 600`, fora do Git; `NODE_ENV=production`, `APP_ENV=production`, `TRUST_PROXY=true`, segredos gerados (`openssl rand`), `STORAGE_LOCAL_PATH` fora de `htdocs`.
- [ ] Primeira instalação: `PM2_ENV_FILE=~/pm2.env bash scripts/bootstrap.sh`. Esperado: 3 processos `online` (modo fork), `/api/ready` → `ready`. Já ensaiado localmente em modo produção.
- [ ] Primeiro Super Administrador via `bootstrap-admin` (palavra-passe num ficheiro temporário, apagado depois); activar MFA.

## C. NGINX, domínio e SSL

- [ ] DNS A/AAAA → IP do VPS; site Node.js no CloudPanel; **Let's Encrypt** activo com renovação automática e redirecção HTTPS.
- [ ] Vhost: `/api/` → `127.0.0.1:4000` **directo** (corpo bruto dos webhooks, `proxy_request_buffering off`), `/` → `127.0.0.1:3000`, `client_max_body_size 110m`.
- [ ] Rota do webhook sem registo de query string (protege o token opcional):
  ```nginx
  location = /api/webhooks/appypay {
    access_log off;
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_request_buffering off;
  }
  ```
- [ ] `sudo nginx -t` e testes: `/api/health`, `/api/ready`, `/` (200), `POST /api/webhooks/appypay` de teste → `IGNORED`; `/api/docs` → 404.
- [ ] Firewall: apenas 22/80/443 públicas; MySQL, Redis, 3000 e 4000 só em 127.0.0.1.

## D. Backups, restauro e monitorização

- [ ] `scripts/backup.sh` diário (cron), retenção 14 dias, **cópia fora do VPS** cifrada.
- [ ] Restauro testado numa BD isolada: `scripts/restore-test.sh <dump>` (verifica migrações, equilíbrio do ledger e triggers). Já testado localmente.
- [ ] Monitorização externa de `https://DOMINIO/api/ready`; alertas de disco e memória (80 %); Admin → Filas e intervenções (jobs em intervenção, pagamentos divergentes, deriva de saldos); Admin → Financeiro → Liquidações pendentes (devoluções a aguardar reconciliação; alerta após 5 tentativas).
- [ ] Worker com o agendamento `settlement` activo (a cada 15 min): confirmar no arranque e após cada deploy.
- [ ] Plano de rollback compreendido: reverter código não reverte migrações (DEPLOY §10).

## E. E-mail

- [ ] SMTP configurado (`EMAIL_DELIVERY_ENABLED=true`, `SMTP_*`), SPF/DKIM do domínio; testar a recuperação de palavra-passe e uma notificação.

## F. AppyPay (ver HOMOLOGACAO-APPYPAY.md)

- [ ] Credenciais sandbox; casos A1–A10 executados e registados.
- [ ] Itens não documentados confirmados com a AppyPay (UMM, códigos de falha/expiração, fuso de `dueDate`, regras do `referenceNumber`).
- [ ] Webhook de produção configurado no portal.
- [ ] **Com autorização explícita:** `APPYPAY_ENV=production` + `REAL_PAYMENTS_ENABLED=true`; primeiro pagamento real de valor mínimo, conferido no portal e na reconciliação.

## G. Meta (ver HOMOLOGACAO-META.md)

- [ ] Business Verification; app _Business_; configuração FLB (`FB_CONFIG_ID`); redirect URI `https://DOMINIO/api/integrations/meta/callback`.
- [ ] App Review / Advanced Access das permissões necessárias.
- [ ] System User com as contas de anúncios (uma por anunciante) e as Páginas/IG partilhados; token em `META_SYSTEM_USER_TOKEN`.
- [ ] `META_GRAPH_API_VERSION` fixada (confirmar a mais recente no App Dashboard; documentação de 2026-12-02: v26.0, exemplos em v27.0).
- [ ] **Cotação AOA → moeda das contas** (a Meta não suporta AOA) registada pelo Financeiro com fonte e validade, e processo diário de actualização.
- [ ] Variáveis da conta Puro Marketing: `META_BUSINESS_MANAGER_ID`, `META_AD_ACCOUNT_ID` (importar e atribuir manualmente às organizações), `META_PAGE_ID` (informativa; nunca usada como Página de clientes), `META_CAMPAIGN_DEFAULT_STATUS=PAUSED`.
- [ ] Após o deploy, em Admin → Públicos, rever e (se necessário) usar **Aplicar Angola** para dar nova versão COUNTRY aos públicos existentes (motivo auditado; campanhas anteriores não mudam).
- [ ] Em Admin → Públicos → Negócios associados, confirmar só descrições genéricas (sem dados pessoais) antes de ficarem visíveis a outras empresas.
- [ ] `META_EXCHANGE_RATE_AOA_PER_USD` só como recurso inicial; confirmar que o Financeiro regista cotações diárias (as cotações registadas prevalecem sempre).
- [ ] Ambientes com modelos de público já existentes: confirmar que todos os modelos publicados usam Angola (COUNTRY) — publicar nova versão onde necessário (REQUISITOS-ULTIMA-REUNIAO.md, D6).
- [ ] Rever a fila "Negócios associados" (estado "A rever") antes do arranque comercial.
- [ ] Testes M1–M9 com `AD_PUBLICATION_ENABLED=true` e `META_PUBLICATION_ENABLED=false` (objectos em PAUSED, apagados no fim).
- [ ] **Com autorização explícita:** `META_PUBLICATION_ENABLED=true`; primeira campanha de valor mínimo acompanhada (revisão, gasto, pausa preventiva a 95 %).

## H. Segurança operacional

- [ ] Equipa interna com papéis mínimos e MFA; contas de teste removidas.
- [ ] Segredos nunca em linha de comando nem no Git; rotação documentada (SECURITY.md) e testada.
- [ ] Interruptor global conhecido pela equipa (Admin → Integrações e interruptores) e procedimento de incidente (SECURITY.md).
- [ ] `npm audit` sem vulnerabilidades no commit a implantar; CI verde (MySQL 8.0 e 8.4).

## I. Go/No-Go

| Critério                                    | Responsável         | Evidência                              |
| ------------------------------------------- | ------------------- | -------------------------------------- |
| A–E completos                               | Direcção + DevOps   | este documento assinado                |
| Política de devoluções validada             | Direcção + Jurídico | registo da decisão e versão dos termos |
| MySQL 8.4 LTS em produção (ou plano datado) | DevOps              | `SELECT VERSION()` + restore-test      |
| Homologação AppyPay aprovada                | Financeiro          | registos A1–A10                        |
| Homologação Meta aprovada                   | Gestor de Tráfego   | registos M1–M9                         |
| Autorização explícita para pagamentos reais | Direcção            | registo escrito                        |
| Autorização explícita para publicação real  | Direcção            | registo escrito                        |

## J. Homologação em `demo.puro-marketing.com` (DEPLOY §12)

- [ ] Backup da demo actual (`scripts/backup.sh`) e SHA anterior registado
- [ ] Base nova `pm20_demo` + utilizador MySQL dedicado; base antiga intocada
- [ ] Redis dedicado (6380) a responder; filas com prefixo `pm2:staging`
- [ ] `/home/pm20-demo/pm2.env` (chmod 600): `NODE_ENV=production`, `APP_ENV=staging`, `TRUST_PROXY=true`, `SEED_DEMO=false`, `META_PROVIDER_MODE=real`, `PAYMENT_PROVIDER_MODE=appypay`, URLs `https://demo.puro-marketing.com`
- [ ] `loadConfig()` sem erros; `migrate deploy`; seed sem dados fictícios; saldo inicial zero
- [ ] Administrador criado com `bootstrap-admin` e MFA activo
- [ ] PM2 com `ecosystem.demo.config.cjs` (processos `pm20-demo-*`), `health`/`ready` OK
- [ ] NGINX: Basic Auth em tudo excepto `POST /api/webhooks/appypay`; `nginx -t` OK
- [ ] AppyPay sandbox A1–A10 sem divergências; depois **uma** cobrança GPO autorizada (HOMOLOGACAO-APPYPAY §4); UMM inactivo
- [ ] Meta: OAuth real, campanha `PM20-HOMOLOGACAO-AAAAMMDD-XXXX` criada em PAUSED e verificada por leitura da API; activação só com confirmação escrita (campanha, orçamento, período, conta)
- [ ] Plano de rollback (DEPLOY §12.8) revisto antes de começar
