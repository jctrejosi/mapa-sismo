#!/usr/bin/env bash
#
# Compila y FIRMA el APK de release de Monitor sísmico (Capacitor + Android).
#
# Uso:
#   ./build-apk.sh                 # compila, firma, verifica y publica en la web
#   ./build-apk.sh --install       # además instala en el dispositivo por USB
#   ./build-apk.sh --no-publish    # no copia el APK a "interfaz web/public/apk/"
#
# Por qué un script: Gradle no arranca sin JDK y Android SDK en el PATH, y el
# APK debe publicarse en la web solo cuando la firma está verificada.
#
# Rutas sobrescribibles: JAVA_HOME, ANDROID_HOME, GRADLE_USER_HOME.
set -euo pipefail

cd "$(dirname "$0")"

INSTALL=0
PUBLISH=1
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    --no-publish) PUBLISH=0 ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $arg" >&2; exit 1 ;;
  esac
done

export JAVA_HOME="${JAVA_HOME:-/home/gaia/Android/jdk21}"
export ANDROID_HOME="${ANDROID_HOME:-/home/gaia/Android/sdk}"
# Reutiliza el caché de Gradle de la máquina si existe (evita bajar la distro).
if [ -z "${GRADLE_USER_HOME:-}" ] && [ -d /home/gaia/Android/gradle-home ]; then
  export GRADLE_USER_HOME=/home/gaia/Android/gradle-home
fi
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

if [ ! -x "$JAVA_HOME/bin/javac" ]; then
  echo "ERROR: JAVA_HOME ($JAVA_HOME) no tiene un JDK válido (falta bin/javac)." >&2
  exit 1
fi
if [ ! -d "$ANDROID_HOME/build-tools" ]; then
  echo "ERROR: ANDROID_HOME ($ANDROID_HOME) no tiene build-tools." >&2
  exit 1
fi
if ! command -v node >/dev/null; then
  echo "ERROR: falta node (se requiere >= 22.12)." >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "ERROR: Node $(node -v) es demasiado antiguo; se requiere 22.12+." >&2
  echo "       Ejecuta 'nvm use' en la raíz del repo antes de compilar." >&2
  exit 1
fi

if [ ! -f signing/monitor-signing.properties ]; then
  echo "ERROR: falta signing/monitor-signing.properties (credenciales de firma)." >&2
  echo "Consulta signing/README.md." >&2
  exit 1
fi

echo "JDK:      $JAVA_HOME"
echo "SDK:      $ANDROID_HOME"
echo "Node:     $(node -v)"
echo

# 1) Web compilada + copiada al proyecto nativo.
npm run sync:android

# 2) APK de release (firmado con signing/monitor-signing.properties).
(cd android && ./gradlew assembleRelease)

APK="android/app/build/outputs/apk/release/app-release.apk"
[ -f "$APK" ] || { echo "ERROR: no se generó $APK" >&2; exit 1; }

APKSIGNER="$(ls "$ANDROID_HOME"/build-tools/*/apksigner | sort -V | tail -1)"
AAPT2="$(ls "$ANDROID_HOME"/build-tools/*/aapt2 | sort -V | tail -1)"

# 3) Verificación de firma: aborta si el APK no está firmado con la clave de release.
if ! "$APKSIGNER" verify --print-certs "$APK" > /tmp/apksigner-verify.txt 2>&1; then
  cat /tmp/apksigner-verify.txt >&2
  echo "ERROR: la firma del APK no se pudo verificar." >&2
  exit 1
fi
grep -E "Signer #1 certificate DN|Signer #1 certificate SHA-256 digest" /tmp/apksigner-verify.txt || true

VERSION_CODE="$(sed -n 's/^[[:space:]]*versionCode[[:space:]]\{1,\}\([0-9]\{1,\}\).*/\1/p' android/app/build.gradle | head -n 1)"
VERSION_NAME="$(sed -n 's/^[[:space:]]*versionName[[:space:]]\{1,\}"\([^"]*\)".*/\1/p' android/app/build.gradle | head -n 1)"
[ -n "$VERSION_CODE" ] && [ -n "$VERSION_NAME" ] || {
  echo "ERROR: no se pudo leer versionCode/versionName de android/app/build.gradle" >&2
  exit 1
}

mkdir -p apk
cp "$APK" "apk/monitor-sismico-$VERSION_NAME.apk"

echo
"$AAPT2" dump badging "$APK" | grep -E "^package:|^sdkVersion|^targetSdkVersion" || true
echo "APK:    apk/monitor-sismico-$VERSION_NAME.apk ($(du -h "apk/monitor-sismico-$VERSION_NAME.apk" | cut -f1))"

# 4) Publicación web: APK + manifiesto de versión que consulta la app
#    instalada para avisar de actualizaciones (ver src/services/appUpdate.ts).
if [ "$PUBLISH" = "1" ]; then
  PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-https://monitor-sismico.jcti.xyz}"
  WEB_APK_DIR="../interfaz web/public/apk"
  SHA256="$(sha256sum "$APK" | cut -d' ' -f1)"
  SIZE="$(wc -c < "$APK" | tr -d ' ')"
  mkdir -p "$WEB_APK_DIR"

  # Cloudflare cachea /apk/ varias horas: el manifiesto apunta a un nombre
  # versionado (clave de caché distinta en cada release) para que el SHA-256
  # descargado siempre coincida. Se conserva el nombre estable para enlaces viejos.
  # Nombre único por contenido: si alguien pide la URL antes de que el deploy
  # termine, Cloudflare guarda un 404 durante horas y ese nombre quedaría
  # inservible. Con el hash corto cada build usa una URL nueva.
  SHA_CORTO="$(printf '%s' "$SHA256" | cut -c1-8)"
  NOMBRE_APK="monitor-sismico-$VERSION_NAME-$SHA_CORTO.apk"
  rm -f "$WEB_APK_DIR"/monitor-sismico-*.apk
  cp "$APK" "$WEB_APK_DIR/$NOMBRE_APK"
  cp "$APK" "$WEB_APK_DIR/monitor-sismico.apk"
  # Notas de la versión para el diálogo de actualización (opcional):
  #   NOTES="Voz sin conexión…" ./build-apk.sh
  NOTES="${NOTES:-}"
  {
    printf '{\n'
    printf '  "versionCode": %s,\n' "$VERSION_CODE"
    printf '  "versionName": "%s",\n' "$VERSION_NAME"
    printf '  "url": "%s/apk/%s",\n' "$PUBLIC_ORIGIN" "$NOMBRE_APK"
    printf '  "sha256": "%s",\n' "$SHA256"
    printf '  "size": %s,\n' "$SIZE"
    if [ -n "$NOTES" ]; then printf '  "notes": "%s",\n' "$NOTES"; fi
    printf '  "publishedAt": "%s"\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '}\n'
  } > "$WEB_APK_DIR/version.json"
  echo "Web:    $WEB_APK_DIR/$NOMBRE_APK (inmutable)"
  echo "        $WEB_APK_DIR/monitor-sismico.apk (nombre estable)"
  echo "        $WEB_APK_DIR/version.json (versionCode $VERSION_CODE, $VERSION_NAME)"
fi

if [ "$INSTALL" = "1" ]; then
  echo
  echo "Instalando en el dispositivo…"
  adb install -r "$APK"
fi

echo
echo "Listo. Si la app ya estaba instalada con otra firma, Android rechazará la"
echo "actualización: desinstálala primero (adb uninstall xyz.jcti.monitorsismico)."
