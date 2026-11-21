#!/usr/bin/env sh
# Flashea el nodo "sismico" usando el contenedor 'espfix' (PlatformIO + /dev).
#
#   ./flash.sh          flasheo por USB (/dev/ttyUSB0)
#   ./flash.sh --ota    flasheo por WiFi (sismico.local, password: sismico)
#   ./flash.sh --build  sólo compilar
#
# Requisitos: el contenedor 'espfix' existe (privileged, -v /dev:/dev,
# -v mapa-sismo:/work) y el puerto serie abre sin error.
set -eu

MODE="${1:-usb}"

docker start espfix >/dev/null 2>&1 || true

case "$MODE" in
  --ota|ota)
    docker exec espfix sh -c 'cd /work/esp32 && pio run -e esp32dev_ota -t upload'
    ;;
  --build|build)
    docker exec espfix sh -c 'cd /work/esp32 && pio run'
    ;;
  *)
    docker exec espfix sh -c 'cd /work/esp32 && pio run -t upload'
    ;;
esac
