#!/usr/bin/env bash
# Backup MySQL + configuração + media (sem passwords na linha de comando: usa --defaults-extra-file temporário).
set -euo pipefail
ENV_FILE="${PM2_ENV_FILE:-$HOME/pm2.env}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/pm2}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
set -a; source "$ENV_FILE"; set +a
umask 077
mkdir -p "$BACKUP_DIR"
TS="$(date -u +%Y%m%dT%H%M%SZ)"

# Extrai credenciais do DATABASE_URL para um ficheiro temporário 600.
read -r DB_USER DB_PASS DB_HOST DB_PORT DB_NAME < <(node -e '
  const u = new URL(process.env.DATABASE_URL);
  console.log([decodeURIComponent(u.username), decodeURIComponent(u.password), u.hostname, u.port || 3306, u.pathname.slice(1)].join(" "));')
CNF="$(mktemp)"; trap 'rm -f "$CNF"' EXIT
printf '[client]\nuser=%s\npassword=%s\nhost=%s\nport=%s\n' "$DB_USER" "$DB_PASS" "$DB_HOST" "$DB_PORT" > "$CNF"

mysqldump --defaults-extra-file="$CNF" --single-transaction --routines --triggers --no-tablespaces --set-gtid-purged=OFF "$DB_NAME" | gzip -9 > "$BACKUP_DIR/db-$DB_NAME-$TS.sql.gz"
cp "$ENV_FILE" "$BACKUP_DIR/env-$TS.bak"
if [[ "${STORAGE_DRIVER:-local}" == "local" && -d "${STORAGE_LOCAL_PATH:-}" ]]; then
  tar -czf "$BACKUP_DIR/media-$TS.tar.gz" -C "$STORAGE_LOCAL_PATH" .
fi
find "$BACKUP_DIR" -type f -mtime +"$RETENTION_DAYS" -delete
echo "Backup concluído em $BACKUP_DIR ($TS)"
