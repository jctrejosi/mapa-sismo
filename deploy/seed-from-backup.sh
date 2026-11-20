#!/usr/bin/env bash
# Siembra la base de producción desde el dump legado backups/bk.sql.
#
#   bash deploy/seed-from-backup.sh
#
# Es idempotente: `merge-bk.js` inserta solo las filas que faltan (dedupe por
# id y, en reportes_danos, por radicado) y ajusta las secuencias. No borra nada.
#
# El contenedor de la API monta ./backups como /app/legacy-backups (solo
# lectura); el esquema ya existe porque el backend aplica las migraciones al
# arrancar. Pensado para ejecutarse UNA vez tras el primer despliegue.
set -Eeuo pipefail

API="${API_CONTAINER:-monitor_api}"
DUMP="${DUMP_PATH:-/app/legacy-backups/bk.sql}"
SCRIPT="/app/backend/dist/scripts/merge-bk.js"

if ! docker inspect "$API" >/dev/null 2>&1; then
  echo "ERROR: no existe el contenedor $API" >&2
  exit 1
fi

if ! docker exec "$API" test -f "$SCRIPT"; then
  echo "ERROR: falta $SCRIPT dentro de $API (¿imagen vieja? redespliega)." >&2
  exit 1
fi

if ! docker exec "$API" test -f "$DUMP"; then
  echo "ERROR: falta $DUMP dentro de $API (revisa el montaje ./backups)." >&2
  exit 1
fi

echo "→ Sembrando desde $DUMP…"
docker exec "$API" node "$SCRIPT" "$DUMP"
echo "✔ Siembra completada"
