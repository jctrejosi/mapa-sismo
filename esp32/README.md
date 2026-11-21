# Nodo de emergencia "sismico" (ESP32)

Punto de acceso WiFi + cola persistente que permite que varios teléfonos con la
APK `Monitor Sísmico` se comuniquen **sin internet**.

Basado en la estructura de `tesis/esp32` (WiFi + MQTT + cola de mensajes),
reducido a lo que necesita la red de emergencia.

## Qué hace

```
   ┌─────────────┐   WiFi "sismico"   ┌──────────────┐
   │  APK SOS    │ ─────────────────► │              │
   │ (emisor)    │  POST /api/sos     │              │
   └─────────────┘                    │    ESP32     │ ──STA──► backend / MQTT
   ┌─────────────┐   WebSocket :81    │  192.168.4.1 │        (cuando hay red)
   │  APK        │ ◄────────────────► │              │
   │ (buscador)  │  GET /api/sos      │  LittleFS    │
   └─────────────┘                    └──────────────┘
```

1. Levanta **siempre** el AP `sismico` (`sismico123`, canal 6) en
   `http://192.168.4.1`, con DNS cautivo y mDNS (`http://sismico.local`).
2. Todo SOS o reporte se **escribe en LittleFS antes de responder**: si el
   teléfono se aleja o el nodo se reinicia, el mensaje sigue ahí.
3. Los buscadores conectados reciben la alerta **al instante por WebSocket** y,
   si llegaron tarde, la recuperan con `GET /api/sos` (o al reconectarse).
4. Cuando el nodo consigue internet (STA, p. ej. el hotspot del celular) o un
   broker MQTT, su puente **vacía la cola** hacia el backend: sólo marca un
   mensaje como enviado cuando la petición devuelve 2xx.
5. Cachea `GET /api/public/reportes` para servirlo sin conexión en
   `/api/cache/reportes`.

## Endpoints

| Método | Ruta | Uso |
| ------ | ---- | --- |
| POST | `/api/sos` | Encola y difunde un SOS (JSON) |
| GET | `/api/sos?since=<ts>&limit=<n>` | Últimos mensajes (para el buscador) |
| POST | `/api/sos/ack` | `{"id":"..."}` el buscador confirma que lo atendió |
| POST | `/api/reportes` | Encola un reporte offline (idempotente por `id`) |
| GET | `/api/queue` | `{total, pending, capacity}` |
| GET | `/api/status` | Estado del nodo y de la red |
| GET | `/api/clients` | Teléfonos asociados al AP (MAC + RSSI) |
| GET | `/api/cache/reportes` | Snapshot de `/api/public/reportes` |
| WS | `ws://192.168.4.1:81` | Eventos en vivo (`sos`, `reporte`, `ack`) |

### Payload mínimo (SOS)

```json
{ "id": "uuid-del-telefono", "kind": "sos", "lat": 5.0703, "lng": -75.5138,
  "ts": 1763690000000, "battery": 0.62, "msg": "bajo escombros" }
```

Campos opcionales: `path` (ruta del backend a la que reenviar, p. ej.
`/sectores`) y `payload` (cuerpo original del reporte). El nodo añade `seq`,
`rx`, `fwd` y `att` para gestionar la cola.

> La deduplicación en el backend se apoya en la cabecera `X-Idempotency-Key`
> (el nodo la envía igual al `id`). Si el backend aún no la implementa, un
> reintento podría duplicar el reporte, no el mensaje en la cola.

## Configuración

Todo en `include/app_config.h`:

- `AP_SSID` / `AP_PASSWORD` — red `sismico` / `sismico123` (debe coincidir con
  `SISMICO_SSID` en `interfaz web movile/src/services/wifiNetwork.ts`).
- `STA_SSID` / `STA_PASSWORD` — red opcional con internet (vacío = sólo AP).
- `BACKEND_BASE` — backend al que se reenvía la cola.
- `MQTT_HOST` / `MQTT_PORT` — si se define, se usa MQTT en vez de HTTP.
- `QUEUE_CAPACITY` — mensajes guardados (por defecto 128).

## Compilar y flashear

```sh
pio run                              # compilar
pio run -t upload                    # USB (requiere CH340 sano)
pio device monitor                   # logs a 115200
pio run -e esp32dev_ota -t upload    # OTA por WiFi (password: sismico)
```

Uso actual de memoria: **RAM 18.8 %**, **Flash 90.4 %** (entra con OTA).

## Verificado en hardware (ESP32-D0WDQ6, 4 MB)

| Prueba | Resultado |
| ------ | --------- |
| Red `sismico` (WPA2) | ✅ señal 100, IP `192.168.4.1` |
| `POST /api/sos` | ✅ `queued:true` |
| Idempotencia (mismo `id`) | ✅ `duplicate:true`, no duplica |
| Validación (sin `lat`/`lng`) | ✅ HTTP 400 |
| Cola persistente | ✅ sobrevive al reflash (LittleFS va aparte del firmware) |
| Offline no gasta reintentos | ✅ `att:0` tras varios ciclos sin transporte |
| `POST /api/sos/ack` | ✅ elimina el mensaje |
| CORS + preflight `OPTIONS` | ✅ (imprescindible para el WebView de la APK) |
| WebSocket `:81` | ✅ saludo `hello` y difusión `{"t":"sos",…}` en vivo |
| `GET /api/clients` | ✅ MAC + RSSI de los teléfonos asociados |

Para probar el WebSocket: `docker exec espfix python /work/esp32/tools/ws-probe.py 192.168.4.1 10`

## Notas de diseño

- **MQTT**: el nodo es *cliente*, no broker. Un broker completo en el ESP32 no
  aporta nada aquí porque el WebView de la APK no puede hablar MQTT crudo; los
  teléfonos usan HTTP/WebSocket. La fiabilidad la da la cola en LittleFS, no el
  QoS.
- **Sin LoRa**: para decenas de metros con teléfonos, WiFi 2.4 GHz del ESP32
  cubre más y todos los móviles ya lo traen. LoRa sólo tendría sentido para
  enlaces de kilómetros entre nodos fijos.
- **Rango**: cada APK unida al nodo extiende la cobertura de facto; para más
  alcance conviene mover el nodo a altura y evitar muros. Un segundo ESP32 como
  repetidor ESP-NOW es la evolución natural.
