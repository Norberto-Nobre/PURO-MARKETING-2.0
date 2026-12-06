#!/usr/bin/env bash
# Actualização segura em produção. NUNCA usa migrate reset, db push --accept-data-loss nem git reset --hard.
set -euo pipefail
APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV_FILE="${PM2_ENV_FILE:-$HOME/pm2.env}"
BRANCH="${DEPLOY_BRANCH:-main}"
ECOSYSTEM="${ECOSYSTEM_FILE:-ecosystem.config.cjs}"   # demo: ECOSYSTEM_FILE=ecosystem.demo.config.cjs
cd "$APP_DIR"
[[ "$(id -u)" -eq 0 ]] && { echo "Não execute como root."; exit 1; }

echo "→ verificar estado do repositório"
[[ "$(git rev-parse --abbrev-ref HEAD)" == "$BRANCH" ]] || { echo "Branch actual não é $BRANCH"; exit 1; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "Alterações locais não commitadas — abortado"; exit 1; }
PREV_SHA="$(git rev-parse HEAD)"
git fetch origin "$BRANCH"
git merge --ff-only "origin/$BRANCH" || { echo "Não é fast-forward — abortado"; exit 1; }
NEW_SHA="$(git rev-parse HEAD)"
[[ "$PREV_SHA" == "$NEW_SHA" ]] && { echo "Já actualizado ($NEW_SHA)."; exit 0; }

echo "→ backup antes das migrações"
bash scripts/backup.sh

echo "→ dependências e build"
npm ci --no-audit --no-fund
npm run build

echo "→ estado das migrações"
(cd packages/database && set -a && source "$ENV_FILE" && set +a && npx prisma migrate status) || true
echo "→ migrate deploy (não destrutivo)"
(set -a && source "$ENV_FILE" && set +a && npm run db:deploy)
(set -a && source "$ENV_FILE" && set +a && npm run db:seed)

echo "→ reload PM2"
PM2_ENV_FILE="$ENV_FILE" pm2 reload $ECOSYSTEM --update-env
sleep 5
set -a; source "$ENV_FILE"; set +a
if ! curl -fsS "http://127.0.0.1:${API_PORT:-4000}/api/ready" >/dev/null; then
  echo "✗ readiness falhou após deploy $NEW_SHA. Rollback de CÓDIGO: git checkout $PREV_SHA && npm ci && npm run build && pm2 reload $ECOSYSTEM"
  echo "  Atenção: migrações aplicadas NÃO são revertidas automaticamente (ver plano de rollback em docs/DEPLOY-HOSTINGER-CLOUDPANEL.md)."
  exit 1
fi
curl -fsS -o /dev/null "http://127.0.0.1:${WEB_PORT:-3000}/" && echo "✓ Deploy $PREV_SHA → $NEW_SHA concluído."
