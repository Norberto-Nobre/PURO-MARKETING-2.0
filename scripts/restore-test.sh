#!/usr/bin/env bash
# Teste de restauro ISOLADO: restaura um dump para uma BD *_restore_test e verifica integridade. Nunca toca produção.
set -euo pipefail
DUMP="${1:?uso: restore-test.sh <db-xxx.sql.gz>}"
TARGET_DB="${RESTORE_DB:-pm2_restore_test}"
[[ "$TARGET_DB" == *_test ]] || { echo "BD de destino tem de terminar em _test"; exit 1; }
MYSQL=(mysql ${MYSQL_DEFAULTS:+--defaults-extra-file="$MYSQL_DEFAULTS"})
"${MYSQL[@]}" -e "DROP DATABASE IF EXISTS \`$TARGET_DB\`; CREATE DATABASE \`$TARGET_DB\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
gunzip -c "$DUMP" | "${MYSQL[@]}" "$TARGET_DB"
"${MYSQL[@]}" "$TARGET_DB" -e "
  SELECT COUNT(*) AS migrations FROM _prisma_migrations WHERE finished_at IS NOT NULL;
  SELECT COUNT(*) AS unbalanced FROM (SELECT entry_id FROM ledger_lines GROUP BY entry_id HAVING SUM(amount_minor) <> 0) x;
  SELECT COUNT(*) AS triggers FROM information_schema.triggers WHERE trigger_schema = '$TARGET_DB';"
echo "Restauro de teste concluído em $TARGET_DB"
