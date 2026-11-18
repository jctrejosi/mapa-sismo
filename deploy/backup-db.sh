#!/usr/bin/env bash
# Respaldo de la base de datos de producción (contenedor `monitor_db`).
#
#   bash deploy/backup-db.sh
#
# Genera /home/deploy/backups/monitor-sismico_<fecha>.dump (formato custom de
# pg_dump) y conserva los últimos 30 días.
set -Eeuo pipefail

CONTAINER="${DB_CONTAINER:-monitor_db}"
DB="${DB_NAME:-monitor_sismico}"
OUT_DIR="${BACKUP_DIR:-/home/deploy/backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$OUT_DIR/monitor-sismico_${STAMP}.dump"

mkdir -p "$OUT_DIR"

if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "ERROR: no existe el contenedor $CONTAINER" >&2
  exit 1
fi

echo "→ Volcando $DB ($CONTAINER) a $OUT"
docker exec "$CONTAINER" pg_dump -U postgres -Fc "$DB" > "$OUT"
chmod 600 "$OUT"

# Retención: 30 días.
find "$OUT_DIR" -maxdepth 1 -name 'monitor-sismico_*.dump' -mtime +30 -delete

echo "✔ Respaldo listo: $OUT ($(du -h "$OUT" | cut -f1))"
