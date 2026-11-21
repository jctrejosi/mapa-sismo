# Monitor sísmico — app móvil (Android + iOS)

App de **Monitor sísmico** empaquetada con [Capacitor](https://capacitorjs.com/)
para Android e iOS. Es la misma interfaz de `interfaz web` (React + Vite +
Tailwind), pero el bundle viaja **dentro de la app**: el WebView sirve los
archivos localmente y solo se usa la red para la API y las teselas del mapa.

```
src/, assets/, index.html   → UI (copia de "interfaz web")
capacitor.config.ts         → identidad de la app y del WebView
resources/                  → icono y splash de origen (1024×1024 / 2732×2732)
android/                    → proyecto nativo Android (Gradle)
ios/                        → proyecto nativo iOS (Xcode + Swift Package Manager)
apk/                        → APK compilada (artefacto, no se versiona)
```

| Plataforma | Package / Bundle ID | Mínimo | Salida |
|---|---|---|---|
| Android | `xyz.jcti.monitorsismico` | Android 7.0 (API 24) | `.apk` |
| iOS | `xyz.jcti.monitorsismico` | iOS 15 | `.app` / `.ipa` |

## Requisitos

| Herramienta | Versión | Notas |
|---|---|---|
| Node.js | ≥ 22.12 | `npm` es suficiente, no hace falta pnpm |
| JDK | 21 | solo Android; lo exige el Android Gradle Plugin |
| Android SDK | platform 36, build-tools 36.0.0 | solo Android; o Android Studio reciente |
| macOS + Xcode | Xcode 16 o superior | **solo iOS** (no se puede compilar en Linux) |

Para Android, con Android Studio instalado el SDK se detecta solo. Sin él:

```bash
export JAVA_HOME=/ruta/al/jdk21
export ANDROID_HOME=/ruta/al/android-sdk
export PATH="$JAVA_HOME/bin:$PATH"
```

## Comandos

```bash
npm install          # dependencias web + Capacitor

npm run dev          # solo navegador, con hot reload (proxy local a :3000)
npm run build        # bundle web en dist/
npm run sync         # build + copia dist/ y plugins a Android e iOS
npm run sync:android # solo Android
npm run sync:ios     # solo iOS

npm run apk          # Android: sync + APK de depuración
npm run apk:release  # Android: sync + APK de release (sin firmar, ver abajo)
npm run android      # Android: sync + abre el proyecto en Android Studio
npm run ios          # iOS: sync + abre el proyecto en Xcode
npm run icons        # regenera iconos/splash de ambas plataformas
```

## Android

La APK de depuración queda en:

```
android/app/build/outputs/apk/debug/app-debug.apk
```

Instalación por USB con
`adb install -r android/app/build/outputs/apk/debug/app-debug.apk`, o copiando el
archivo al teléfono y abriéndolo (hay que permitir "instalar apps desconocidas").
También hay una copia en `apk/monitor-sismico-1.0.0-debug.apk`.

La orientación está fijada en vertical, el tema sigue al sistema (claro u
oscuro, ver «Tema claro y oscuro»), y el manifest declara
los permisos de **ubicación** que el WebView pide en tiempo de ejecución.

## iOS

El proyecto iOS se genera y sincroniza desde este repo, pero **compilarlo,
firmarlo y ejecutarlo requiere macOS con Xcode**. Las dependencias nativas usan
**Swift Package Manager** (`ios/App/CapApp-SPM/Package.swift`), así que no hace
falta CocoaPods.

```bash
npm install
npm run ios          # build web + cap sync ios + abre Xcode
```

En Xcode:

1. Selecciona el target **App** → pestaña *Signing & Capabilities*.
2. Elige tu *Team* (una cuenta de Apple Developer, gratuita sirve para probar en
   un dispositivo propio). Xcode ajusta el perfil automáticamente.
3. Elige un simulador o un dispositivo conectado y pulsa **Run** (⌘R).

Para línea de comandos, siempre desde macOS:

```bash
npx cap run ios --target <device-id>   # tras npm run sync:ios
```

Notas:

- El `Info.plist` ya trae los textos de permiso de **ubicación**, **cámara** y
  **fotos**; sin ellos iOS cierra la app al pedir esos recursos.
- `Info.plist` ya no fuerza `UIUserInterfaceStyle`: la app sigue la apariencia
  del sistema (ver «Tema claro y oscuro»).
- Para App Store: *Product → Archive* y distribuir con App Store Connect
  (TestFlight para pruebas internas). La app necesita un certificado y un
  `Provisioning Profile` de tu cuenta.

> El `ios/` de este repo se creó y sincronizó en Linux: está completo, pero el
> primer build debe hacerse en un Mac (Xcode resuelve los paquetes y compila).

## Tema claro y oscuro

La interfaz sigue el tema del sistema (`prefers-color-scheme`). El botón del
encabezado alterna **automático → claro → oscuro** y la elección se guarda en
`localStorage` (`cr_theme`). La lógica está en `src/theme.ts` y
`src/components/ThemeToggle.tsx`; `index.html` aplica el tema antes de pintar.

- **Colores:** variables `--c-*` al inicio de `src/index.css` (un bloque claro y
  dos oscuros, uno para el sistema y otro para el modo forzado: si cambias un
  valor oscuro, cámbialo en los dos). Para fondos, textos y bordes nuevos usa
  esas variables, no colores hex.
- **Mapa:** las teselas de OpenStreetMap se oscurecen con un filtro CSS
  (`--map-tile-filter`), sin tocar el código de cada mapa.
- **Barras del sistema:** siguen al sistema, no al botón. Si el teléfono está en
  claro y se fuerza el oscuro (o al revés), los iconos de la barra de estado
  pueden quedar con poco contraste. Para controlarlos desde la app haría falta
  `@capacitor/status-bar`; no está instalado.
- **Pantalla de arranque:** sigue siendo clara.
- **Sincronía:** estos cambios existen también en `interfaz web`; mantén las
  dos carpetas iguales.

## Modo ahorro

Reduce el uso de batería y datos. Se activa solo cuando el navegador lo indica
y también con un botón manual (en el menú lateral «Más» en móvil, y junto al
botón de tema en el encabezado en PC). Ciclo del botón: automático → activado →
desactivado; «desactivado» anula la detección. La lógica está en `src/saver.ts`.

- **Detección automática:** ahorro de datos del navegador, red 2G/lenta,
  `prefers-reduced-data` y batería ≤ 20 % sin cargar. Solo funciona donde el
  navegador expone esas señales (Chrome en Android). **Safari en iPhone no las
  expone**: ahí solo sirve el botón manual.
- **Qué hace:** sin animaciones, transiciones ni desenfoques (`data-saver="on"`
  en `<html>`, ver `index.css`); las fotos no se descargan hasta tocarlas
  (`SaverImg`); y el mapa principal carga menos teselas y sin animaciones. Lo
  del mapa se aplica al volver a abrir la pestaña Mapa.
- **Preferencia:** `localStorage` clave `cr_saver` (`on` / `off`; sin valor es
  automático).

## Modo voz del chat

El micrófono del asistente Sísmico (`src/components/ChatbotWidget.tsx`) funciona
como **interruptor**: se toca una vez para encender el modo voz y otra para
apagarlo («Apagar el micrófono»). Con el modo encendido la app escucha frases
completas (detección de voz en `src/voice/useVoiceListener.ts`), transcribe,
responde y lee la respuesta en voz alta.

- **Voz de Sísmico:** motor de síntesis **nativo** del teléfono
  (`@capacitor-community/text-to-speech`, `src/voice/speak.ts`); si no hay voz en
  español o falla, usa la del navegador. El texto siempre queda escrito en el chat.
- **Transcripción:** con red, cada frase se sube al backend, que la transcribe
  (Groq y, de respaldo, Paimon). Sin red, o si el servidor no responde, se
  transcribe **en el teléfono con Vosk** (`vosk-browser`, `src/voice/vozLocal.ts`);
  el modelo en español (~38 MB) va dentro de la APK, así que no necesita descarga.
- **Órdenes habladas** (`src/voice/wakeWord.ts`):

| Orden | Efecto |
|---|---|
| «detente» (también «detén», «deténgase») | Sísmico calla **y se apaga el micrófono** |
| «para» (también «alto», «silencio», «espera»…) | Sísmico calla, el micrófono sigue encendido |
| «repite» | Vuelve a decir la última respuesta |
| «cierra» (también «adiós», «hasta luego») | Cierra el chat |

## Notificaciones del sistema

Las alertas de la app (CO₂, solicitudes de ayuda, reportes nuevos) también se
publican en la bandeja del teléfono, para verlas con la app en segundo plano.
Usa `@capacitor/local-notifications` (`src/services/systemNotifications.ts`).

- **Permiso:** se pide al arrancar la app junto con los demás (Android 13+ e iOS),
  en `src/services/permissions.ts`. Si se niega, los avisos siguen viéndose
  dentro de la app.
- **Canal Android:** `alertas` («Alertas y avisos», importancia alta, con
  vibración); Android 8+ lo exige.
- **Icono de la barra de estado:** `ic_stat_sismico`
  (`android/app/src/main/res/drawable/`), configurado como `smallIcon` en
  `capacitor.config.ts`.
- Solo funciona en la app nativa; en el navegador no hace nada.

## Configuración de la API

El WebView no tiene proxy, así que la URL del backend debe ser absoluta. Se
define en `.env.production`:

```env
VITE_API_URL=https://monitor-sismico.jcti.xyz
```

`src/api/client.ts` le agrega el sufijo `/api` si falta. Para apuntar a un
backend distinto, edita `.env.production` (o crea `.env.local` para desarrollo)
y vuelve a ejecutar `npm run sync`.

### CORS (importante)

Cada plataforma usa un origen de WebView distinto:

| Plataforma | Origen |
|---|---|
| Android | `https://localhost` |
| iOS | `capacitor://localhost` |

El backend acepta ambos orígenes **siempre**, para peticiones normales y para
el stream SSE de `/api/events`: `backend/src/main.ts` los añade a la lista de
CORS aunque `FRONTEND_ORIGIN` no los incluya (no los puede usar un sitio web
real, así que es seguro hacerlo). Aun así, los valores por defecto de
`docker-compose.yml`, `deploy/docker-compose.yml` y `db/docker-compose.yml`
también los traen.

Si en el servidor de producción el mapa de la APK sale vacío (sin marcadores) o
no llegan notificaciones en vivo, revisa los orígenes efectivos del contenedor:

```bash
docker logs monitor_api | grep CORS
```

Debe listar `https://localhost` y `capacitor://localhost`.

## Qué cambia respecto a `interfaz web`

- `vite.config.ts`: `base: './'` para que el bundle funcione desde el WebView y
  sin los plugins de Figma Make.
- `src/index.css`: tipografías **Work Sans** y **Nunito** empaquetadas en
  `src/fonts/` (antes venían de Google Fonts), y `padding-top` con
  `env(safe-area-inset-top)` para no quedar bajo la barra de estado o el notch.
- `src/App.tsx`: el botón "atrás" de Android cierra el menú lateral, vuelve al
  mapa o minimiza la app (plugin `@capacitor/app`).
- `index.html`: `viewport-fit=cover`, `theme-color` y sin metas de caché.
- `capacitor.config.ts`: `appId` `xyz.jcti.monitorsismico`, nombre
  "Monitor sísmico", `androidScheme: https` (iOS conserva `capacitor://`).
- `android/`: tema DayNight (`values-night/styles.xml` define las barras en
  oscuro), orientación vertical e icono/splash propios.
- `ios/`: `Info.plist` con permisos de ubicación/cámara/fotos, apariencia clara y
  orientación vertical en iPhone; icono/splash propios.
- `src/components/ImageInput.tsx`: en la app el botón "Tomar foto" abre la
  cámara del sistema (el WebView solo lo hace si el `accept` es `image/*`).

Los enlaces externos (`wa.me`, Google Maps, `tel:`) se abren en el navegador o
la app correspondiente del sistema en ambas plataformas.

## Iconos y splash

Los archivos de origen están en `resources/`:

| Archivo | Uso |
|---|---|
| `icon.png` | icono 1024×1024 |
| `icon-foreground.png` | capa frontal del icono adaptativo (Android 8+) |
| `icon-background.png` | fondo del icono adaptativo |
| `splash.png` | splash 2732×2732 |

Son el icono y la pantalla de inicio de **Sísmico**. Para cambiarlos, reemplaza
esos archivos y ejecuta `npm run icons`: regenera los iconos y el splash de
Android e iOS a partir de `resources/`. (El icono pequeño de las notificaciones,
`ic_stat_sismico`, es un drawable aparte y no lo toca ese comando.)

## Versión de la app

- **Android**: `versionCode` (entero creciente) y `versionName` en
  `android/app/build.gradle`.
- **iOS**: `CURRENT_PROJECT_VERSION` y `MARKETING_VERSION` en Xcode
  (target *App* → *General*, o `agvtool`).

Ambas deben subir antes de cada entrega. El actualizador de la APK compara
**`versionCode`** (entero creciente): si no lo subes, la app instalada no verá la
nueva versión aunque cambie el `versionName`.

## Firma del release Android

La firma ya está configurada en `android/app/build.gradle`: lee
`signing/monitor-signing.properties` (ignorado por git) y firma `release` con
`signing/monitor-sismico.jks`. Huellas y detalles en `signing/README.md`.

```bash
./build-apk.sh                 # compila + firma + verifica y publica en la web
./build-apk.sh --install       # además instala en el dispositivo por USB
./build-apk.sh --no-publish    # no copia nada a interfaz web/public/apk/
```

El script exige Node 22.12+ (o aborta con un mensaje claro), fuerza un JDK con
`JAVA_HOME` y el SDK con `ANDROID_HOME`, y vuelve a verificar la firma con
`apksigner` antes de copiar el APK.

Para Google Play hace falta un AAB: `cd android && ./gradlew bundleRelease`.

## Actualizaciones de la APK

Las apps ya instaladas avisan solas cuando hay una versión nueva:

1. Sube `versionCode` y `versionName` en `android/app/build.gradle`.
2. Ejecuta `./build-apk.sh`: además del APK, escribe
   `interfaz web/public/apk/version.json` con `versionCode`, `versionName`,
   `url`, `sha256`, `size` y `publishedAt`.
3. Despliega la web. La app consulta `/apk/version.json` al abrirse, al volver
   del segundo plano y cada 6 h; si el `versionCode` publicado es mayor que el
   suyo, muestra la barra «Nueva versión disponible».

Al pulsar **Actualizar**, el plugin nativo `AppUpdatePlugin` descarga el APK,
comprueba el SHA-256 del manifiesto y abre el instalador de Android. La primera
vez Android pedirá «Instalar apps desconocidas»: actívalo y vuelve a pulsar
Actualizar. Si la descarga nativa falla, se abre la descarga en el navegador.
«Ahora no» recuerda el `versionCode` descartado y no vuelve a avisar hasta la
siguiente versión.

El botón **Buscar actualización** del menú lateral distingue tres resultados:
hay una versión nueva (abre el diálogo de actualización), «Tu app está
actualizada (versión X)» y «No se pudo comprobar…» (sin red, servidor caído o
manifiesto inválido; no es lo mismo que estar al día). Fuera de la APK de
Android solo informa que la búsqueda no está disponible.

> **Debug y oficial no se actualizan una sobre otra.** `npm run apk` firma con la
> clave de debug de cada máquina; la APK oficial (`./build-apk.sh`) usa
> `signing/monitor-sismico.jks`. Al tener firmas distintas, Android rechaza
> instalar una sobre la otra (y la actualización dentro de la app fallará): hay
> que desinstalar primero. Ver `signing/README.md`.

Puedes probar el aviso sin publicar nada apuntando a otro manifiesto:

```bash
VITE_UPDATE_URL=http://localhost:8080/apk/version.json npm run dev
```
