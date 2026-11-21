#include "bridge.h"

#include <HTTPClient.h>
#include <LittleFS.h>
#include <WiFi.h>

#include "app_config.h"
#include "mqtt/client.h"
#include "store/queue.h"
#include "wifi_ap.h"

namespace {

constexpr const char* CACHE_DIR = "/cache";
constexpr const char* CACHE_PATH = "/cache/reportes.json";
constexpr const char* CACHE_TMP = "/cache/reportes.tmp";

unsigned long g_last_tick = 0;
unsigned long g_last_cache = 0;
bool g_force = false;

bool postJson(const String& url, const String& body, const char* id) {
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(8000);
  if (!http.begin(url)) return false;

  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Sismico-Id", id);
  // Idempotencia: el backend debe deduplicar por esta cabecera si la soporta.
  http.addHeader("X-Idempotency-Key", id);
  http.addHeader("X-Device-Id", wifi_ap::device_uid());

  const int code = http.POST(body);
  http.end();

  if (code >= 200 && code < 300) return true;
  Serial.printf("[BRIDGE] %s -> HTTP %d\n", url.c_str(), code);
  return false;
}

bool sendOne(JsonDocument& doc) {
  const char* id = doc["id"] | "";
  if (!id[0]) return false;

  // 1) MQTT, si hay broker configurado y conectado.
  if (mqtt::connected()) {
    String body;
    serializeJson(doc, body);
    const String sub = String("uplink/") + (doc["kind"] | "sos") + "/" + id;
    return mqtt::publish_json(sub.c_str(), body);
  }

  // 2) HTTP contra el backend, sólo con STA asociado.
  if (!wifi_ap::sta_connected()) return false;

  String path = doc["path"] | "";
  if (path.length() == 0 || path[0] != '/') path = DEFAULT_SOS_PATH;

  String body;
  if (doc["payload"].is<JsonObject>()) {
    serializeJson(doc["payload"], body);
  } else {
    serializeJson(doc, body);
  }

  return postJson(String(BACKEND_BASE) + path, body, id);
}

void sendPending() {
  // Sin transporte no se intenta nada: así no se gastan reintentos estando
  // offline y el mensaje se enviará cuando vuelva la conectividad.
  if (!mqtt::connected() && !wifi_ap::sta_connected()) return;

  JsonDocument doc;
  for (int i = 0; i < SEND_PER_TICK; i++) {
    if (!queue::oldest_pending(doc)) break;
    const char* id = doc["id"] | "";

    if (sendOne(doc)) {
      queue::mark_forwarded(id);
      Serial.printf("[BRIDGE] enviado %s\n", id);
    } else {
      queue::bump_attempt(id);
      break;  // no insistas: vuelve en el siguiente ciclo
    }
    doc.clear();
  }
}

}  // namespace

namespace bridge {

void begin() {
  if (!LittleFS.exists(CACHE_DIR)) LittleFS.mkdir(CACHE_DIR);
}

void tick() {
  if (g_force || millis() - g_last_tick >= BRIDGE_INTERVAL) {
    g_last_tick = millis();
    g_force = false;
    sendPending();
    refresh_cache(false);
  }
}

void notify() {
  g_force = true;
  if (wifi_ap::sta_connected() || mqtt::connected()) sendPending();
}

void refresh_cache(bool force) {
  if (!wifi_ap::sta_connected()) return;
  if (!force && millis() - g_last_cache < CACHE_INTERVAL) return;
  if (queue::pending() > 0) return;  // prioridad: sacar los mensajes propios

  g_last_cache = millis();

  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(10000);

  const String url = String(BACKEND_BASE) + "/api/public/reportes";
  if (!http.begin(url)) return;

  const int code = http.GET();
  if (code != 200) {
    Serial.printf("[CACHE] %s -> HTTP %d\n", url.c_str(), code);
    http.end();
    return;
  }

  File out = LittleFS.open(CACHE_TMP, "w");
  if (!out) {
    http.end();
    return;
  }

  WiFiClient* stream = http.getStreamPtr();
  uint8_t buf[512];
  size_t written = 0;

  // Copia en streaming: nunca se guarda el payload entero en RAM.
  while (written < CACHE_MAX_BYTES) {
    const int avail = stream->available();
    if (avail <= 0) {
      if (!http.connected()) break;
      delay(10);
      continue;
    }
    const size_t chunk = (size_t)avail < sizeof(buf) ? (size_t)avail : sizeof(buf);
    const size_t n = stream->readBytes(buf, chunk);
    if (n == 0) break;
    out.write(buf, n);
    written += n;
  }

  out.close();
  http.end();

  if (written == 0) {
    LittleFS.remove(CACHE_TMP);
    return;
  }

  LittleFS.remove(CACHE_PATH);
  LittleFS.rename(CACHE_TMP, CACHE_PATH);
  Serial.printf("[CACHE] reportes: %u bytes\n", (unsigned)written);
}

String cache_json() {
  File f = LittleFS.open(CACHE_PATH, "r");
  if (!f) return String("{}");
  String out;
  out.reserve(f.size() + 1);
  while (f.available()) out += (char)f.read();
  f.close();
  return out.length() ? out : String("{}");
}

}  // namespace bridge
