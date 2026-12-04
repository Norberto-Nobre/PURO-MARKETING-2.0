# Implantação — Hostinger VPS KVM 2 · Ubuntu 24.04 · CloudPanel

> Este guia **não foi executado** contra o VPS real (sem autorização para aceder ao servidor, DNS ou produção). Foi ensaiado localmente o equivalente (MySQL 8.0, Redis 7, Node 22) e o CI executa toda a bateria em **MySQL 8.0 e 8.4 LTS**: build de produção, migrations, seed, arranque dos 3 processos, health/readiness, backup e restauro isolado. Substitua `DOMINIO`, `SITEUSER` e caminhos pelos valores reais.

## 0. Verificações prévias (sem alterar nada)

```bash
nproc; free -h; df -h /; lsb_release -a
node -v; npm -v; mysql --version; redis-server --version || true
sudo ss -ltnp | grep -E ':(80|443|3000|3306|4000|6379)\b'
clpctl --version; ls /home   # sites/utilizadores existentes no CloudPanel
```

Confirme que o motor é **MySQL 8** (não MariaDB) e que as portas 3000/4000 estão livres (senão escolha outras e ajuste `API_PORT`/`WEB_PORT`, NGINX e `ecosystem.config.cjs`). Não reinstale o CloudPanel nem altere sites existentes.

### Versão do MySQL — recomendado: **MySQL 8.4 LTS** (INF-2)

| Versão             | Estado                                                            | Uso no PM2.0                                          |
| ------------------ | ----------------------------------------------------------------- | ----------------------------------------------------- |
| **MySQL 8.4 LTS**  | Suporte de longo prazo (LTS) com correcções de segurança          | **Recomendada para produção**                         |
| MySQL 8.0          | **Fim de vida desde abril de 2026** (sem correcções de segurança) | Compatível (testada no CI), apenas transitória        |
| MariaDB (qualquer) | Motor diferente                                                   | **Não suportado** (CHECKs/triggers/JSON não testados) |

- **Compatibilidade garantida pelo CI:** cada commit corre migrações (CHECKs, triggers de imutabilidade do ledger, JSON), testes unitários, de integração e E2E em **MySQL 8.0 e 8.4** (matriz em `.github/workflows/ci.yml`). A aplicação não usa funcionalidades exclusivas de nenhuma das duas versões.
- **Diferenças do 8.4 relevantes para a instalação** (já verificadas pelo CI):
  - `mysql_native_password` vem desactivado por omissão: crie o utilizador da aplicação com o plugin por omissão (`caching_sha2_password`), que o Prisma suporta. Não reactive `mysql_native_password`.
  - `default_authentication_plugin` foi removido (usar `authentication_policy` se for preciso alterar).
  - `restrict_fk_on_non_standard_key=ON`: todas as chaves estrangeiras do schema referem chaves primárias/únicas — compatível.
  - O _binary logging_ continua activo por omissão: aplica-se a mesma regra dos triggers (secção 2).
- **Servidor novo:** escolha MySQL 8.4 na instalação do CloudPanel, **se a sua versão do CloudPanel a oferecer** (confirmar na documentação oficial do CloudPanel qual o `DB_ENGINE` disponível; não assumir). Se só oferecer 8.0, pode instalar com 8.0 e planear a actualização.
- **Servidor existente com 8.0 e outros sites** — a actualização do motor afecta todos os sites; nunca a fazer sem janela e aprovação. Plano recomendado:
  1. `mysql --version` e `SELECT VERSION();` (registar a versão actual); inventário das bases de outros sites.
  2. Backup completo (`scripts/backup.sh` + `mysqldump --all-databases --single-transaction --triggers --routines --events` dos restantes sites) e cópia para fora do VPS.
  3. Ensaio fora do VPS: restaurar o dump num MySQL 8.4 isolado (ex.: contentor `mysql:8.4`) e correr `RESTORE_DB=pm2_restore_test bash scripts/restore-test.sh <dump>` (migrations, equilíbrio do ledger e triggers) e o `mysqlsh util.checkForServerUpgrade()` sobre a instância 8.0.
  4. Janela de manutenção: interruptor global de publicação, `pm2 stop pm2-worker pm2-api pm2-web`, actualização 8.0 → 8.4 (actualização directa suportada entre estas versões, seguindo o procedimento oficial do MySQL/CloudPanel), `prisma migrate status`, arranque e `/api/ready`.
  5. Rollback: restaurar o backup numa instância 8.0 (o _downgrade_ in-place de 8.4 para 8.0 não é suportado).
- **Verificação após a instalação ou actualização:**

```bash
mysql -e "SELECT VERSION(); SELECT @@log_bin, @@log_bin_trust_function_creators, @@authentication_policy;"
cd ~/htdocs/DOMINIO/pm2.0 && set -a && . ~/pm2.env && set +a && npx prisma migrate status --schema packages/database/prisma/schema.prisma
curl -fsS https://DOMINIO/api/ready
```

## 1. Site no CloudPanel e DNS

1. DNS: registos **A** (e **AAAA** se tiver IPv6) de `DOMINIO` para o IP do VPS.
2. CloudPanel → _Sites_ → _Add Site_ → **Create a Node.js Site** → domínio `DOMINIO`, versão Node **22 LTS**, porta da app **3000**, utilizador do site `SITEUSER` (dedicado).
3. _SSL/TLS_ → **Let's Encrypt** para `DOMINIO`; activar redirecção HTTPS.

## 2. Base de dados e Redis

CloudPanel → _Databases_ → criar base `pm2_prod` e utilizador dedicado com password forte (gerada pelo painel). Privilégios mínimos necessários: `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP, TRIGGER` **apenas** em `pm2_prod`; sem acesso remoto.

Os triggers de imutabilidade exigem, com binary logging activo (padrão no MySQL 8), uma de duas opções (escolher com o DBA):

- (a) executar `prisma migrate deploy` com um utilizador administrativo (credenciais de `clpctl db:show:master-credentials`) só para migrações; ou
- (b) `SET PERSIST log_bin_trust_function_creators = 1;` (decisão consciente; documentar).

Redis local (como root, uma vez): `apt install redis-server`; em `/etc/redis/redis.conf`: `bind 127.0.0.1 ::1`, `protected-mode yes`, `requirepass <forte>`, `maxmemory 256mb`, `maxmemory-policy noeviction` (BullMQ exige noeviction); `systemctl enable --now redis-server`. MySQL e Redis **não** são expostos publicamente (firewall do Hostinger/CloudPanel: só 22, 80, 443).

## 3. Ficheiro de ambiente protegido

Como `SITEUSER`: copie `.env.example` para `~/pm2.env`, `chmod 600 ~/pm2.env` e preencha (exemplo de valores **não secretos**):

```
NODE_ENV=production
APP_ENV=production
APP_URL=https://DOMINIO
FRONTEND_URL=https://DOMINIO
DATABASE_URL=mysql://pm2_prod_user:<password>@127.0.0.1:3306/pm2_prod
REDIS_URL=redis://:<password>@127.0.0.1:6379/0
AUTH_SECRET=<openssl rand -hex 32>
TOKEN_ENCRYPTION_KEY=<openssl rand -base64 32>
TRUST_PROXY=true
STORAGE_DRIVER=local
STORAGE_LOCAL_PATH=/home/SITEUSER/pm2-storage
META_PROVIDER_MODE=real
PAYMENT_PROVIDER_MODE=appypay
AD_PUBLICATION_ENABLED=false
META_PUBLICATION_ENABLED=false
# Conta Puro Marketing (ver docs/INTEGRATIONS-META.md); valores reais só no servidor
META_BUSINESS_MANAGER_ID=
META_AD_ACCOUNT_ID=
META_PAGE_ID=
META_CAMPAIGN_DEFAULT_STATUS=PAUSED
META_EXCHANGE_RATE_AOA_PER_USD=
REAL_PAYMENTS_ENABLED=false
APPYPAY_ENV=sandbox
```

Nunca passe passwords na linha de comando nem as guarde no Git.

## 4. Primeira instalação

```bash
sudo -iu SITEUSER
npm i -g pm2                       # no utilizador do site
cd ~/htdocs/DOMINIO
git clone git@github.com:Norberto-Nobre/PURO-MARKETING-2.0.git pm2.0   # deploy key read-only
cd pm2.0 && git checkout main
PM2_ENV_FILE=~/pm2.env bash scripts/bootstrap.sh   # npm ci, generate, build, migrate deploy, seed, pm2 start, health
pm2 startup   # executar como root o comando indicado, para arrancar após reboot
pm2 save
```

Primeiro administrador (password num ficheiro temporário 600, apagado depois):

```bash
install -m 600 /dev/null ~/admin.pw && nano ~/admin.pw
set -a && source ~/pm2.env && set +a && ADMIN_EMAIL=admin@DOMINIO ADMIN_NAME="Nome" ADMIN_PASSWORD_FILE=~/admin.pw npm run bootstrap-admin -w packages/database && shred -u ~/admin.pw
```

## 5. NGINX (vhost do CloudPanel)

CloudPanel → site → _Vhost_: manter o bloco gerado e substituir os `location` do proxy por (o `/api/` vai **directamente** à API, preservando corpo bruto dos webhooks, cookies e cabeçalhos):

```nginx
client_max_body_size 110m;

location /api/ {
  proxy_pass http://127.0.0.1:4000;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_request_buffering off;      # uploads e corpo bruto dos webhooks
  proxy_read_timeout 120s;
}

location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
}
```

Acrescentar também, antes de `location /api/`, a rota do webhook sem registo de _query string_, para que o token opcional `APPYPAY_WEBHOOK_SECRET` não fique nos logs:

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

Validar: `sudo nginx -t && sudo systemctl reload nginx`; depois:

```bash
curl -fsS https://DOMINIO/api/health
curl -fsS https://DOMINIO/api/ready
curl -fsS -o /dev/null -w '%{http_code}\n' https://DOMINIO/
curl -fsS -X POST https://DOMINIO/api/webhooks/appypay -H 'content-type: application/json' -d '{"merchantTransactionId":"TESTE"}'   # espera {"received":true,"status":"IGNORED"}
```

`/api/docs` não é servido em produção.

## 6. URLs para os portais

| Portal                                  | Campo                     | Valor                                                                                    |
| --------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- |
| Meta — Facebook Login for Business      | Valid OAuth Redirect URIs | `https://DOMINIO/api/integrations/meta/callback` (= `FB_REDIRECT_URI`)                   |
| Meta — App                              | App Domains / Site URL    | `DOMINIO` / `https://DOMINIO`                                                            |
| Meta — Política de privacidade / termos | URLs                      | `https://DOMINIO/privacidade`, `https://DOMINIO/termos`                                  |
| AppyPay                                 | Callback/Webhook          | `https://DOMINIO/api/webhooks/appypay` (+ `?token=<APPYPAY_WEBHOOK_SECRET>` se definido) |

## 7. Recursos do KVM 2, logs e monitorização

- PM2 em **modo fork** (um processo por aplicação): `api` 600 MB, `worker` 500 MB (1 instância, publicação serializada), `web` 700 MB (`max_memory_restart`). Worker de IA pesado **não** corre localmente.
- Logs: `pm2 install pm2-logrotate && pm2 set pm2-logrotate:max_size 20M && pm2 set pm2-logrotate:retain 14`.
- Media: `STORAGE_LOCAL_PATH` com `chmod 750`, fora de `htdocs`; limite de upload 100 MB (NGINX 110 MB).
- Monitorização: `pm2 monit`; _uptime check_ externo a `https://DOMINIO/api/ready` (503 se MySQL/Redis/migrations falharem); alertas da equipa em Admin → Filas e intervenções (jobs em intervenção, pagamentos divergentes, deriva de saldo) e Admin → Financeiro → _Liquidações pendentes_ (devoluções a aguardar a reconciliação do gasto; alerta automático após 5 tentativas falhadas); vigiar disco (`df -h`) e memória (`free -h`) — alerta a 80 %.

## 8. Backups

`scripts/backup.sh` (mysqldump `--single-transaction --triggers` + ficheiro de ambiente + media, ficheiros 600, retenção 14 dias, credenciais via ficheiro temporário — nunca na linha de comando). Cron do `SITEUSER`:

```
15 2 * * * PM2_ENV_FILE=$HOME/pm2.env BACKUP_DIR=$HOME/backups/pm2 bash $HOME/htdocs/DOMINIO/pm2.0/scripts/backup.sh >> $HOME/backups/backup.log 2>&1
```

Copiar backups para fora do VPS (ex.: armazenamento S3 com encriptação). **Testar restauro** periodicamente numa BD isolada: `RESTORE_DB=pm2_restore_test bash scripts/restore-test.sh <dump>` (verifica migrations, equilíbrio do ledger e triggers).

## 9. Actualizações

```bash
sudo -iu SITEUSER && cd ~/htdocs/DOMINIO/pm2.0
PM2_ENV_FILE=~/pm2.env DEPLOY_BRANCH=main bash scripts/deploy.sh
```

O script: verifica branch e alterações locais, `git fetch` + **fast-forward** apenas, **backup antes das migrações**, `npm ci`, build, `prisma migrate status`, `migrate deploy` (não destrutivo), seed idempotente, `pm2 reload`, readiness e smoke. **Proibido em produção**: `prisma migrate reset`, `prisma db push --accept-data-loss`, `git reset --hard`.

## 10. Rollback

- **Código**: `git checkout <SHA anterior> && npm ci && npm run build && PM2_ENV_FILE=~/pm2.env pm2 reload ecosystem.config.cjs`.
- **Base de dados**: reverter código **não** reverte migrações. As migrações devem ser aditivas/compatíveis com a versão anterior (expandir → migrar → contrair em releases separadas). Se uma migração tiver de ser desfeita: activar interruptor global, parar o worker (`pm2 stop pm2-worker`), restaurar o backup feito pelo `deploy.sh` numa BD nova, validar com `restore-test.sh`, trocar `DATABASE_URL` e reiniciar — com análise do que foi registado entre o backup e o incidente (pagamentos/ledger) e reconciliação manual auditada.

## 11. Checklist de passagem a produção

- [ ] Validação jurídica: termos, privacidade (Lei 22/11, APD), regime da carteira pré-paga, publicidade regulada.
- [ ] Validação fiscal: IVA/taxas sobre o serviço (`taxBps` real na regra de taxas), faturação certificada AGT (os recibos actuais são internos não fiscais).
- [ ] Regra de taxas comercial publicada pelo Financeiro (a ilustrativa não existe em produção).
- [ ] Política de devoluções (Admin → Financeiro) validada pelo jurídico/comercial e reflectida nos termos; prazo de reporte (`settlementDelayHours`, por omissão 24 h) confirmado.
- [ ] MySQL **8.4 LTS** no VPS (ou plano datado de actualização a partir de 8.0, que está em fim de vida).
- [ ] AppyPay: documentação contratual, homologação sandbox (GPO/REF; UMM só quando documentado), callback configurado, primeiro pagamento real mínimo.
- [ ] Meta: Business Verification, App Review/acesso avançado, System User com contas e activos, `META_GRAPH_API_VERSION` fixada, testes de leitura, ensaio em PAUSED.
- [ ] Cotação AOA/moeda das contas publicitárias registada (se as contas não forem em AOA) e processo de actualização.
- [ ] SMTP configurado e testado (`EMAIL_DELIVERY_ENABLED=true`) — verificação de e-mail e recuperação dependem dele.
- [ ] Primeiro Super Administrador com MFA; equipa com papéis mínimos.
- [ ] Backups automáticos + cópia externa + restauro testado; monitorização de `/api/ready`, disco e memória.
- [ ] Revisão de segurança final e teste de carga ligeiro no KVM 2.
- [ ] Só então, e com autorização explícita: `REAL_PAYMENTS_ENABLED=true` + `APPYPAY_ENV=production`; `AD_PUBLICATION_ENABLED=true`; por fim `META_PUBLICATION_ENABLED=true`.

## 12. Instância de homologação `demo.puro-marketing.com` (comandos do operador, por ordem)

> Estado: **PENDENTE — não executado.** O assistente não tem acesso ao VPS; estes comandos são para o operador. Não alteram o domínio principal, a versão anterior, a API antiga, os DNS existentes nem outros projectos; não reinstalam servidor, CloudPanel, MySQL ou Redis. Valores reais só em `/home/pm20-demo/pm2.env`.

Ficheiros de apoio no repositório: `ecosystem.demo.config.cjs`, `deploy/demo/pm2.env.example` (modelo sem valores), `deploy/demo/nginx-demo.conf.example`.

**12.1 Verificações e backup (antes de mexer em nada)**

```bash
sudo -iu pm20-demo
cd /home/pm20-demo/pm20 && git status && git rev-parse HEAD > ~/pre-homologacao.sha
pm2 ls                                   # registar processos actuais (nomes, estado)
redis-cli -p 6380 ping                   # instância Redis dedicada já existente (pedirá AUTH se configurado)
ss -ltnp | grep -E ':3000|:4000|:6380'   # portas da demo
PM2_ENV_FILE=/home/pm20-demo/pm2.env bash scripts/backup.sh   # backup da base actual da demo + pm2.env
```

**12.2 Base NOVA e utilizador MySQL dedicado** (CloudPanel → Databases, ou como administrador MySQL; palavra-passe gerada no servidor, nunca colada no chat):

```sql
CREATE DATABASE pm20_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'pm20_demo'@'127.0.0.1' IDENTIFIED BY '<gerada no servidor>';
GRANT ALL PRIVILEGES ON pm20_demo.* TO 'pm20_demo'@'127.0.0.1';
```

A base antiga **não** é apagada nem migrada (nenhum saldo, pagamento ou dado contabilístico anterior é importado).

**12.3 Código e ambiente**

```bash
cd /home/pm20-demo/pm20
git fetch origin claude/identidade-visual-homologacao-real
git checkout claude/identidade-visual-homologacao-real     # ou main, depois do merge autorizado
cp deploy/demo/pm2.env.example /home/pm20-demo/pm2.env.novo  # preencher NO SERVIDOR
chmod 600 /home/pm20-demo/pm2.env.novo
# rever o ficheiro e só depois substituir (o anterior fica guardado pelo backup.sh)
mv /home/pm20-demo/pm2.env.novo /home/pm20-demo/pm2.env
npm ci --no-audit --no-fund
npm run build
set -a; . /home/pm20-demo/pm2.env; set +a
node -e "require('./packages/config/dist').loadConfig()" && echo CONFIG_OK   # recusa fake/mock em produção
npm run db:deploy        # base nova: aplica todas as migrações (nunca migrate reset)
npm run db:seed          # SEED_DEMO=false: apenas papéis/regras base, sem dados fictícios, saldo zero
ADMIN_EMAIL=<e-mail do administrador> ADMIN_PASSWORD_FILE=<ficheiro 600 temporário> npm run bootstrap-admin -w packages/database
shred -u <ficheiro 600 temporário>
```

**12.4 Processos**

```bash
pm2 delete <nomes antigos da demo, se existirem>      # só processos da demo, nunca de outros projectos
pm2 start ecosystem.demo.config.cjs && pm2 save
curl -fsS http://127.0.0.1:4000/api/health && curl -fsS http://127.0.0.1:4000/api/ready
```

**12.5 NGINX** — CloudPanel → site `demo.puro-marketing.com` → Vhost: aplicar `deploy/demo/nginx-demo.conf.example` (Basic Auth em tudo, excepção apenas em `/api/webhooks/appypay`). Depois `sudo nginx -t && sudo systemctl reload nginx` e:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://demo.puro-marketing.com/                       # 401 sem Basic Auth
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://demo.puro-marketing.com/api/webhooks/appypay \
  -H 'content-type: application/json' -d '{"merchantTransactionId":"TESTE"}'                    # 200, status IGNORED
```

**12.6 Primeiro acesso:** entrar como administrador, configurar MFA, confirmar em Admin → Integrações: Meta `real`, AppyPay `sandbox`, publicação desligada. Seguir `HOMOLOGACAO-APPYPAY.md §4` e `HOMOLOGACAO-META.md §6`.

**12.7 Actualizações seguintes:** `DEPLOY_BRANCH=<branch> ECOSYSTEM_FILE=ecosystem.demo.config.cjs PM2_ENV_FILE=/home/pm20-demo/pm2.env bash scripts/deploy.sh` (backup, build, `migrate deploy`, reload, verificação de prontidão).

**12.8 Rollback da demo**

1. Código: `git checkout $(cat ~/pre-homologacao.sha) && npm ci && npm run build && pm2 reload ecosystem.demo.config.cjs --update-env`.
2. Ambiente: repor o `env-<data>.bak` guardado pelo `backup.sh` em `/home/pm20-demo/pm2.env` (chmod 600) e `pm2 reload … --update-env`.
3. Base: a base nova `pm20_demo` pode ser descartada (só tem dados de homologação); a base anterior nunca foi alterada. Se for preciso repor um backup: `scripts/restore-test.sh` primeiro numa base temporária, depois restauro manual autorizado.
4. NGINX: repor o Vhost anterior (copiar antes de editar) e `sudo nginx -t && sudo systemctl reload nginx`.
5. Pagamentos/Meta: `REAL_PAYMENTS_ENABLED=false`, `APPYPAY_ENV=sandbox`, `AD_PUBLICATION_ENABLED=false`, `META_PUBLICATION_ENABLED=false`; campanhas de teste ficam PAUSED (apagar no Gestor de Anúncios se necessário).
