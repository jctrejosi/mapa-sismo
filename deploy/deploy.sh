#!/usr/bin/env bash
# ============================================================
# Despliegue de Monitor sísmico en el VPS (Debian 12 + Docker).
#
# Uso (en el servidor, como `deploy`):
#   bash deploy/deploy.sh                 # despliega origin/dev
#   bash deploy/deploy.sh origin/dev      # ref explícito
#   bash deploy/deploy.sh <sha>           # un commit concreto
#
# Lo usa el auto-despliegue por sondeo (jcti-autodeploy): cada 2 minutos
# compara origin/dev con el último SHA desplegado y ejecuta este script.
#
# El checkout vive en /home/deploy/monitor-sismico. `.env` está ignorado por
# git y vive solo en el servidor: el checkout NO lo toca y sobrevive a los
# despliegues. La base de datos y las imágenes están en volúmenes con nombre.
# ============================================================
set -Eeuo pipefail

ROOT="${DEPLOY_PATH:-/home/deploy/monitor-sismico}"
TARGET="${1:-origin/${DEPLOY_BRANCH:-dev}}"

# origin/dev -> dev ; origin/master -> master ; un SHA deja DEPLOY_BRANCH.
case "$TARGET" in
  origin/*) BRANCH="${TARGET#origin/}" ;;
  *)        BRANCH="${DEPLOY_BRANCH:-dev}" ;;
esac
COMPOSE=(docker compose -f "$ROOT/docker-compose.yml")

log() { printf '[monitor-sismico-deploy] %s\n' "$*"; }
die() { printf '[monitor-sismico-deploy] ERROR: %s\n' "$*" >&2; exit 1; }

cd "$ROOT" 2>/dev/null || die "No existe DEPLOY_PATH=$ROOT"
[[ -f docker-compose.yml ]] || die "Falta $ROOT/docker-compose.yml"
[[ -r .env ]] || die "Falta $ROOT/.env (600); el checkout no lo toca, pero es obligatorio"
command -v git >/dev/null || die "git no está instalado"
command -v docker >/dev/null || die "docker no está instalado"
docker info >/dev/null 2>&1 || die "Docker no responde (revisa systemctl status docker)"

git_here() {
  git -c safe.directory="$ROOT" -c core.hooksPath=/nonexistent -C "$ROOT" "$@"
}

wait_healthy() {
  local name="$1" tries="${2:-36}" state=unknown
  for _ in $(seq 1 "$tries"); do
    state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$name" 2>/dev/null || echo missing)"
    case "$state" in
      healthy|running) return 0 ;;
    esac
    sleep 5
  done
  docker logs --tail 120 "$name" >&2 2>/dev/null || true
  die "$name no arrancó (último estado: $state)"
}

log "Repositorio: $ROOT"
log "Objetivo   : $TARGET"

git_here fetch --prune origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
git_here rev-parse --verify --quiet "$TARGET^{commit}" >/dev/null \
  || die "El ref '$TARGET' no existe tras el fetch"

git_here checkout -f -B "$BRANCH" "$TARGET"
COMMIT="$(git_here rev-parse --short=12 HEAD)"
log "Checkout en $BRANCH: $COMMIT — $(git_here log -1 --pretty=%s)"

"${COMPOSE[@]}" config --quiet || die "docker compose config falló (revisa .env)"

log "Construyendo imágenes (api + web + admin)…"
"${COMPOSE[@]}" build backend web admin

log "Levantando servicios…"
"${COMPOSE[@]}" up -d --remove-orphans

wait_healthy monitor_db 24
wait_healthy monitor_api 72
wait_healthy monitor_web 24
wait_healthy monitor_admin 24

log "Despliegue completado: $COMMIT"
