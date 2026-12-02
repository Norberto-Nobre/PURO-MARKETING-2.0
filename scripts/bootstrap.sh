#!/usr/bin/env bash
# Primeira instalação no VPS (como utilizador do site, NÃO root). Não contém passwords.
# Uso: APP_DIR=/home/<site-user>/htdocs/<dominio>/pm2.0 PM2_ENV_FILE=~/pm2.env bash scripts/bootstrap.sh
set -euo pipefail
APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV_FILE="${PM2_ENV_FILE:-$HOME/pm2.env}"
cd "$APP_DIR"

[[ "$(id -u)" -eq 0 ]] && { echo "Não execute como root."; exit 1; }
[[ -f "$ENV_FILE" ]] || { echo "Ficheiro de ambiente em falta: $ENV_FILE (copie .env.example e preencha)"; exit 1; }
[[ "$(stat -c %a "$ENV_FILE")" =~ ^6[04]0$ ]] || { echo "Permissões inseguras em $ENV_FILE (use chmod 600)"; exit 1; }
node -e 'const [M]=process.versions.node.split(".").map(Number); if(M<22){console.error("Node >= 22 LTS necessário");process.exit(1)}'
command -v pm2 >/dev/null || { echo "Instale o PM2: npm i -g pm2 (no utilizador do site)"; exit 1; }

set -a; source "$ENV_FILE"; set +a
[[ "${NODE_ENV:-}" == "production" ]] || echo "Aviso: NODE_ENV não é production"
mkdir -p "${STORAGE_LOCAL_PATH:?STORAGE_LOCAL_PATH em falta}" && chmod 750 "$STORAGE_LOCAL_PATH"

echo "→ npm ci";               npm ci --no-audit --no-fund
echo "→ prisma generate";      npm run db:generate
echo "→ build";                npm run build
echo "→ migrate deploy";       npm run db:deploy
echo "→ seed idempotente";     npm run db:seed
echo "→ arranque PM2";         PM2_ENV_FILE="$ENV_FILE" pm2 start ecosystem.config.cjs && pm2 save
sleep 5
curl -fsS "http://127.0.0.1:${API_PORT:-4000}/api/health" && echo
curl -fsS "http://127.0.0.1:${API_PORT:-4000}/api/ready" && echo
echo "Instalação concluída. Crie o primeiro administrador: ADMIN_EMAIL=... ADMIN_PASSWORD_FILE=... npm run bootstrap-admin -w packages/database"
echo "Configure 'pm2 startup' (comando indicado pelo PM2) para arranque após reboot."
