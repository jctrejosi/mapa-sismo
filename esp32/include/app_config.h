#pragma once

// ─────────────────────────────────────────────────────────────────────────────
// Red local de emergencia "sismico"
// ─────────────────────────────────────────────────────────────────────────────
// El ESP32 levanta SIEMPRE su propio punto de acceso (AP). Los teléfonos con la
// APK se conectan a esa red (sin internet) y hablan con el nodo por HTTP/WS en
// http://192.168.4.1 . El nodo guarda todo en LittleFS y lo reenvía al backend
// o al broker MQTT cuando recupera conectividad (STA).

#define DEVICE_HOSTNAME "sismico"

#define AP_SSID       "sismico"
#define AP_PASSWORD   "sismico123"   // WPA2: mínimo 8 caracteres
#define AP_CHANNEL    6
#define AP_HIDDEN     false
#define AP_MAX_CONN   8
#define AP_IP         192, 168, 4, 1
#define AP_GATEWAY    192, 168, 4, 1
#define AP_SUBNET     255, 255, 255, 0

// ─────────────────────────────────────────────────────────────────────────────
// Red con internet (opcional). Si se dejan vacíos, el nodo funciona sólo como
// AP y almacena mensajes hasta que alguien los recoja por WiFi.
// Ejemplo: el hotspot del celular.
// ─────────────────────────────────────────────────────────────────────────────
#define STA_SSID      ""
#define STA_PASSWORD  ""

// Backend público (sin barra final). Se usa para reenviar la cola y para
// cachear GET /api/public/reportes.
#define BACKEND_BASE  "https://monitor-sismico.jcti.xyz"

// Ruta por defecto para mensajes de tipo "sos" que no traigan "path".
// Requiere que el backend exponga ese POST (idempotente por cabecera
// X-Idempotency-Key). Si no existe todavía, el mensaje queda en cola.
#define DEFAULT_SOS_PATH "/api/sos"

// ─────────────────────────────────────────────────────────────────────────────
// Broker MQTT (opcional). Vacío = deshabilitado (se usa HTTP).
// ─────────────────────────────────────────────────────────────────────────────
#define MQTT_HOST     ""
#define MQTT_PORT     1883
#define MQTT_PREFIX   "sismico"

// ─────────────────────────────────────────────────────────────────────────────
// Cola persistente
// ─────────────────────────────────────────────────────────────────────────────
#define QUEUE_CAPACITY   128    // mensajes guardados (se descarta el más viejo)
#define MAX_ATTEMPTS     6      // reintentos por mensaje antes de marcarlo fallido
#define SEND_PER_TICK    4      // mensajes enviados por ciclo del puente
#define BRIDGE_INTERVAL  5000   // ms entre intentos de envío
#define CACHE_INTERVAL   300000 // ms entre refrescos de /api/public/reportes
#define CACHE_MAX_BYTES  65536  // tope del archivo de caché

// ─────────────────────────────────────────────────────────────────────────────
// Varios
// ─────────────────────────────────────────────────────────────────────────────
#define OTA_PASSWORD  "sismico"
#define FIRMWARE_VER  "1.0.0"
