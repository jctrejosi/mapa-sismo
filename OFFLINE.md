# Modo sin conexión (web y APK)

Tras un sismo la red de datos falla. La app sigue sirviendo para lo esencial: ver lo último
del mapa, pedir ayuda, reportar daños y hablar con Sísmico en modo básico. Lo que se reporta sin
señal queda guardado en el teléfono y se envía solo cuando vuelve la red.

## 1. Qué hace

| Sin conexión | Cómo |
| --- | --- |
| Ver el mapa | Cada carga exitosa guarda una copia de los listados (sectores, necesidades, daños, puntos de apoyo, etc.). Sin red se muestran esos datos y una franja avisa "📡 Sin conexión". |
| Pedir ayuda / reportar daños | Si el envío falla por red, el reporte entra a una cola. El aviso dice "Guardado sin conexión" y la franja muestra "N reporte(s) esperando señal". |
| Reenvío | Al volver la red (evento `online`, cada 30 s o al recargar) la cola se envía en orden. Llega una notificación 🔔 con el código o el radicado, y el WhatsApp de siempre. |
| Sísmico | Si el bot no responde por falta de red, contesta en **modo básico** (reglas, sin IA). Ver sección 3. |

Lo que **no** funciona sin red: el bot con IA (DeepSeek/Groq) y los fondos del mapa que no se
hayan visto antes. La voz que lee respuestas sí funciona, porque usa la del teléfono, y la voz a
texto también (ver sección 3c).

## 2. La cola (`src/offline.ts` + `src/store.ts`)

- Se guarda en `localStorage` (`cr_pendientes`). Alcanza para decenas de reportes con foto
  comprimida; si se queda corto, hay que pasarla a IndexedDB.
- "Necesito ayuda" crea un **sector** y luego una **necesidad**. Sin red, el sector recibe un id
  temporal negativo; al reenviar, la necesidad usa el id real (`cr_pendientes_ids`).
- **Una sola pestaña envía a la vez** (`navigator.locks`). Antes del candado, dos pestañas
  abiertas mandaban el mismo reporte dos veces. Ahora está probado con tres pestañas: se envió una vez.
- Si el servidor **rechaza** un reporte (dato inválido), se descarta y se avisa en 🔔: reintentarlo
  no lo arreglaría.
- Pendiente para el equipo: `client_id` en el backend (ver `CONTEXTO-PROYECTO.md`, sección 6) para
  que un reintento nunca duplique, por ejemplo cuando el servidor sí guardó pero la respuesta no llegó.
  Mientras tanto, la detección de duplicados lo marca en el panel.

## 3. Sísmico sin conexión (`src/botOffline.ts` + `src/botOfflineStore.ts`)

- Entiende palabras clave sin importar tildes ni mayúsculas: agua, comida, herido, atrapado,
  refugio, escombros, grietas, "qué hago", "números de emergencia", "dónde hay un punto de apoyo".
- Si no hay palabra clave, **usa los reportes ya cargados como ejemplos**: busca la descripción
  más parecida (trigramas) y toma su tipo. Le dice a la persona que lo clasificó así.
- Riesgo para la vida (atrapado, herido, gas, incendio) → recuerda llamar al 123/119. Las llamadas
  de emergencia suelen salir sin datos.
- Arma el reporte paso a paso (qué pasa → teléfono → barrio/dirección), muestra el resumen y
  pregunta "¿Lo guardo?". Con "sí" lo guarda con el store, o sea a la cola si sigue sin red.
- Usa el GPS si hay permiso (funciona sin datos); si no, el centro de la ciudad más la dirección escrita.
- Un reporte empezado sin red se termina en modo básico aunque la señal vuelva a mitad.

## 3b. Voz a texto sin conexión (solo APK / iOS)

En el chat de la app móvil hay un botón 🎙️ que usa el **reconocedor que trae el teléfono**
(Google en Android, Apple en iOS) con el plugin `@capacitor-community/speech-recognition`
(`src/vozNativa.ts`). Lo que se dice va al chat como si se escribiera: con red responde
DeepSeek y sin red, Sísmico en modo básico.

- **Sin datos** funciona si el teléfono tiene el español descargado para uso sin conexión.
  En Android: Ajustes → Google → Voz → Reconocimiento de voz sin conexión → Español. Si no lo
  tiene, la app lo explica con ese mismo paso a paso y la persona puede escribir mientras tanto.
- Android termina de escuchar solo al callar; en iOS se toca 🎙️ otra vez para terminar.
- En el navegador el botón no aparece: la web sigue con su voz de siempre (Groq/Paimon), que
  necesita red.
- **Para quien compila la APK:** `npm install` en `interfaz web movile/` y compilar como siempre
  (`build-apk.sh` ya corre `npm run sync:android`, que registra el plugin; para iOS, `npx cap sync ios`).
  El permiso `RECORD_AUDIO` lo agrega el plugin solo, y iOS ya tenía los textos de micrófono y voz
  en `Info.plist`. Sube el `versionCode` para que los teléfonos vean la actualización.
- **No probado en un teléfono real** (aquí no hay SDK de Android). Hay que verificar con modo avión:
  1. que el reconocedor funcione sin datos con `es-CO`; si falla, cambiar `IDIOMA` en
     `vozNativa.ts` a `es-US` o `es-ES` según el paquete descargado;
  2. que en iOS reconozca sin conexión. El plugin no pide reconocimiento en el equipo de forma explícita.

## 3c. Voz a texto sin conexión con Vosk en el dispositivo (web y APK)

`src/voice/vozLocal.ts`: Vosk (Kaldi en WASM, paquete `vosk-browser`) con el modelo pequeño en
español `vosk-model-small-es-0.42` (~38 MB, en `public/vosk/*.tgz`). Antes se usó Whisper tiny,
pero oía mal «ayuda» sola y sin red se activaba con cualquier cosa.

- **«Ayuda» sin red:** no se busca en el texto libre. Un segundo reconocedor con gramática
  cerrada (`ayuda`, `ayúdame`, `ayúdenme`, `ayúdeme`, `[unk]`) solo puede elegir entre «ayuda» y
  «otra cosa», con una confianza por palabra (`CONFIANZA_AYUDA`, 0.6). Si se activa sola, súbela;
  si no la oye, bájala. En la consola sale `[voz sin red]` con lo que oyó cada reconocedor.
- **Web:** el modelo se descarga **una vez, con internet**, al activar el modo voz (no con modo
  ahorro) y queda en la Cache API `voz-local`. Sin red, `transcribeAudio()` usa Vosk.
- **APK:** el modelo va **dentro de la APK** (sin red desde el primer arranque). Primero el
  reconocedor del teléfono; si falla, graba la frase (toca el micrófono para terminar, máx. 15 s)
  y la transcribe Vosk.
- Abrir el modelo tarda ~5 s la primera vez; después cada frase ~1 s.

## 4. Archivos

Iguales en `interfaz web/src` e `interfaz web movile/src` (si cambias uno, copia al otro):
`offline.ts`, `store.ts`, `botOffline.ts`, `botOfflineStore.ts`, `components/OfflineBanner.tsx`,
`components/PinModal.tsx`. Cada app tiene su propio `ChatbotWidget.tsx` y su `App.tsx`.

La web además tiene un service worker (`public/sw.js`, de Alejandro) que abre la app sin red en
producción. En la APK no hace falta, porque los archivos van dentro del APK. **La APK solo trae esto
cuando se vuelva a compilar** (`interfaz web movile/build-apk.sh`).

## 5. Pruebas

```bash
cd backend
npx tsx --test "../interfaz web/src/offline.test.ts" "../interfaz web/src/botOffline.test.ts" "../interfaz web movile/src/vozNativa.test.ts"
```

15 pruebas (las 2 últimas cubren los mensajes de error de la voz): la cola y sus ids temporales, cómo se detecta la falta de red, la clasificación por
palabras clave y por ejemplos, los teléfonos, el flujo completo del bot, cancelar y los puntos
cercanos.

**A mano:** abre la app, carga el mapa y en las DevTools pon Network → *Offline*. Publica un
"Necesito ayuda" o habla con Sísmico ("necesito agua"). Vuelve a *Online*: llega la notificación con
el código.
