#include "web.h"

#include <ArduinoJson.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include <WiFi.h>
#include <esp_wifi.h>
#include <time.h>

#include "app_config.h"
#include "bridge.h"
#include "mqtt/client.h"
#include "store/queue.h"
#include "wifi_ap.h"

namespace {

WebServer g_http(80);
WebSocketsServer g_ws(81);
constexpr size_t MAX_BODY = 2048;

uint64_t now_ms() {
  const time_t now = time(nullptr);
  return now > 1600000000 ? (uint64_t)now * 1000ULL : (uint64_t)millis();
}

String sanitize_id(const char* raw) {
  String s;
  if (!raw) return s;
  for (const char* p = raw; *p && s.length() < 40; p++) {
    const char c = *p;
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') || c == '-' || c == '_') {
      s += c;
    }
  }
  return s;
}

// El WebView de la APK corre en https://localhost y el nodo en http://192.168.4.1:
// sin estas cabeceras el navegador bloquea toda petición (CORS + preflight).
void addCors() {
  g_http.sendHeader("Access-Control-Allow-Origin", "*");
  g_http.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  g_http.sendHeader("Access-Control-Allow-Headers",
                    "Content-Type, X-Sismico-Id, X-Idempotency-Key");
  g_http.sendHeader("Access-Control-Max-Age", "86400");
}

const char* methodName() {
  switch (g_http.method()) {
    case HTTP_GET: return "GET";
    case HTTP_POST: return "POST";
    case HTTP_OPTIONS: return "OPTIONS";
    case HTTP_DELETE: return "DELETE";
    default: return "?";
  }
}

void sendJson(int code, const String& body) {
  Serial.printf("[HTTP] %s %s -> %d\n", methodName(), g_http.uri().c_str(), code);
  addCors();
  g_http.sendHeader("Cache-Control", "no-store");
  g_http.send(code, "application/json", body);
}

void sendError(int code, const String& msg) {
  JsonDocument doc;
  doc["ok"] = false;
  doc["error"] = msg;
  String out;
  serializeJson(doc, out);
  sendJson(code, out);
}

// Difunde un mensaje a todos los buscadores conectados por WebSocket.
void broadcastEvent(const char* type, JsonDocument& doc) {
  String base;
  serializeJson(doc, base);
  // {"a":1} -> {"t":"sos","a":1}
  String out = String("{\"t\":\"") + type + "\"," + base.substring(1);
  g_ws.broadcastTXT(out);
}

bool ingest(JsonDocument& doc, String& response, String& error) {
  const String cleanId = sanitize_id(doc["id"] | "");
  const String id = cleanId.length() ? cleanId : ("esp-" + wifi_ap::device_uid() + "-" + String(millis()));
  doc["id"] = id;

  const char* kind = doc["kind"] | "sos";
  const bool isSos = strcmp(kind, "sos") == 0;

  if (isSos) {
    // Las coordenadas son opcionales: un SOS sin GPS sigue siendo útil (el
    // buscador lo localiza por RSSI). Si vienen, deben ser válidas.
    const bool hasLat = doc["lat"].is<double>();
    const bool hasLng = doc["lng"].is<double>();
    if (hasLat != hasLng) {
      error = "lat/lng incompletos";
      return false;
    }
    if (hasLat) {
      const double lat = doc["lat"];
      const double lng = doc["lng"];
      if (lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0) {
        error = "coordenadas fuera de rango";
        return false;
      }
    }
  }

  if (!doc["ts"].is<uint64_t>()) doc["ts"] = now_ms();
  if (!doc["kind"].is<const char*>()) doc["kind"] = kind;

  const bool duplicate = queue::has(id.c_str());
  if (!duplicate && !queue::put(doc)) {
    error = "no se pudo guardar en la cola";
    return false;
  }

  JsonDocument out;
  out["ok"] = true;
  out["id"] = id;
  out["duplicate"] = duplicate;
  out["queued"] = true;
  serializeJson(out, response);

  if (!duplicate) {
    broadcastEvent(isSos ? "sos" : "reporte", doc);
    bridge::notify();
  }
  return true;
}

// ── Handlers ────────────────────────────────────────────────────────────────

void handlePostMessage() {
  const String body = g_http.arg("plain");
  if (body.length() == 0) return sendError(400, "cuerpo vacío");
  if (body.length() > MAX_BODY) return sendError(413, "mensaje demasiado grande");

  JsonDocument doc;
  if (deserializeJson(doc, body)) return sendError(400, "json inválido");

  String response, error;
  if (!ingest(doc, response, error)) return sendError(400, error);
  sendJson(200, response);
}

void handleListMessages() {
  const uint64_t since = g_http.hasArg("since")
                             ? strtoull(g_http.arg("since").c_str(), nullptr, 10)
                             : 0;
  int limit = g_http.hasArg("limit") ? g_http.arg("limit").toInt() : 10;
  if (limit <= 0) limit = 10;
  if (limit > 50) limit = 50;

  JsonDocument out;
  out["ok"] = true;
  out["device"] = wifi_ap::device_uid();
  out["ts"] = now_ms();
  JsonArray items = out["items"].to<JsonArray>();
  queue::list(items, since, (size_t)limit, true);
  out["count"] = items.size();

  String s;
  serializeJson(out, s);
  sendJson(200, s);
}

void handleAck() {
  JsonDocument doc;
  if (deserializeJson(doc, g_http.arg("plain"))) return sendError(400, "json inválido");

  const String id = sanitize_id(doc["id"] | "");
  if (id.length() == 0) return sendError(400, "id requerido");

  const bool removed = queue::remove(id.c_str());
  JsonDocument out;
  out["ok"] = removed;
  out["id"] = id;
  String s;
  serializeJson(out, s);

  if (removed) broadcastEvent("ack", out);
  sendJson(200, s);
}

void handleQueue() {
  JsonDocument out;
  out["ok"] = true;
  out["total"] = (uint32_t)queue::total();
  out["pending"] = (uint32_t)queue::pending();
  out["capacity"] = (uint32_t)QUEUE_CAPACITY;
  String s;
  serializeJson(out, s);
  sendJson(200, s);
}

void handleClients() {
  wifi_sta_list_t stations;
  JsonDocument out;
  out["ok"] = true;
  out["count"] = 0;
  JsonArray arr = out["clients"].to<JsonArray>();

  if (esp_wifi_ap_get_sta_list(&stations) == ESP_OK) {
    for (int i = 0; i < stations.num; i++) {
      char mac[18];
      const uint8_t* m = stations.sta[i].mac;
      snprintf(mac, sizeof(mac), "%02x:%02x:%02x:%02x:%02x:%02x", m[0], m[1], m[2],
               m[3], m[4], m[5]);
      JsonObject c = arr.add<JsonObject>();
      c["mac"] = mac;
      c["rssi"] = stations.sta[i].rssi;
    }
    out["count"] = arr.size();
  }

  String s;
  serializeJson(out, s);
  sendJson(200, s);
}

void handleStatus() {
  const String sta = wifi_ap::sta_ip();

  JsonDocument out;
  out["ok"] = true;
  out["device"] = "sismico";
  out["uid"] = wifi_ap::device_uid();
  out["version"] = FIRMWARE_VER;
  out["uptime_s"] = (uint32_t)(millis() / 1000);
  out["ts"] = now_ms();
  out["ap"]["ssid"] = AP_SSID;
  out["ap"]["ip"] = wifi_ap::ap_ip();
  out["ap"]["clients"] = (uint32_t)WiFi.softAPgetStationNum();
  out["sta"]["connected"] = wifi_ap::sta_connected();
  out["sta"]["ip"] = sta;
  out["queue_total"] = (uint32_t)queue::total();
  out["queue_pending"] = (uint32_t)queue::pending();
  out["mqtt"] = mqtt::connected();
  out["backend"] = BACKEND_BASE;

  String s;
  serializeJson(out, s);
  sendJson(200, s);
}

void handleCache() {
  Serial.printf("[HTTP] GET %s -> 200 (cache)\n", g_http.uri().c_str());
  addCors();
  g_http.sendHeader("Cache-Control", "no-store");
  g_http.send(200, "application/json", bridge::cache_json());
}

void handlePortal() {
  const String apIp = wifi_ap::ap_ip();
  String html;
  html.reserve(1800);
  html += F("<!doctype html><html lang='es'><meta charset='utf-8'>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            "<title>Nodo sismico</title>"
            "<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;"
            "margin:0;padding:24px}h1{font-size:20px;margin:0 0 4px}"
            ".k{color:#94a3b8;font-size:13px}.v{font-weight:700;font-size:15px}"
            ".row{padding:10px 0;border-bottom:1px solid #1e293b}"
            "a{color:#38bdf8}</style>"
            "<h1>Nodo de emergencia</h1><div class='k'>Red local sin internet</div>");
  html += "<div class='row'><div class='k'>Red</div><div class='v'>" AP_SSID "</div></div>";
  html += "<div class='row'><div class='k'>Nodo</div><div class='v'>http://";
  html += apIp;
  html += "</div></div>";
  html += "<div class='row'><div class='k'>Dispositivos conectados</div><div class='v'>";
  html += String(WiFi.softAPgetStationNum());
  html += "</div></div>";
  html += "<div class='row'><div class='k'>Mensajes en cola</div><div class='v'>";
  html += String((unsigned)queue::total());
  html += " (pendientes: ";
  html += String((unsigned)queue::pending());
  html += ")</div></div>";
  html += F("<p class='k'>Abre la app Monitor Sismico, activa el modo buscador para "
            "recibir alertas o usa el boton SOS para emitir una.</p>"
            "<p class='k'><a href='/api/status'>/api/status</a> &middot; "
            "<a href='/api/sos'>/api/sos</a> &middot; "
            "<a href='/api/clients'>/api/clients</a></p></html>");
  g_http.send(200, "text/html; charset=utf-8", html);
}

void handleNotFound() {
  // Preflight CORS: el WebView pregunta antes de cada POST.
  if (g_http.method() == HTTP_OPTIONS) {
    addCors();
    g_http.send(204, "text/plain", "");
    return;
  }

  const String uri = g_http.uri();
  if (uri.startsWith("/api/")) {
    sendError(404, "ruta no encontrada");
    return;
  }
  // Portal cautivo: cualquier otro host termina en el nodo.
  g_http.sendHeader("Location", String("http://") + wifi_ap::ap_ip() + "/", true);
  g_http.send(302, "text/plain", "");
}

void onWsEvent(uint8_t num, WStype_t type, uint8_t* payload, size_t length) {
  if (type == WStype_CONNECTED) {
    JsonDocument hello;
    hello["t"] = "hello";
    hello["device"] = wifi_ap::device_uid();
    hello["queue_total"] = (uint32_t)queue::total();
    String s;
    serializeJson(hello, s);
    g_ws.sendTXT(num, s);
    return;
  }

  if (type != WStype_TEXT) return;

  JsonDocument doc;
  if (deserializeJson(doc, (const char*)payload, length)) {
    g_ws.sendTXT(num, "{\"ok\":false,\"error\":\"json inválido\"}");
    return;
  }

  const char* t = doc["t"] | "";
  if (strcmp(t, "ping") == 0) {
    g_ws.sendTXT(num, "{\"t\":\"pong\"}");
    return;
  }
  if (strcmp(t, "sos") == 0 || strcmp(t, "reporte") == 0) {
    if (doc["kind"].isNull()) doc["kind"] = t;
    String response, error;
    if (!ingest(doc, response, error)) {
      g_ws.sendTXT(num, String("{\"ok\":false,\"error\":\"") + error + "\"}");
    } else {
      g_ws.sendTXT(num, response);
    }
  }
}

}  // namespace

namespace web {

void begin() {
  g_http.on("/", HTTP_GET, handlePortal);
  g_http.on("/api/sos", HTTP_POST, handlePostMessage);
  g_http.on("/api/sos", HTTP_GET, handleListMessages);
  g_http.on("/api/sos/ack", HTTP_POST, handleAck);
  g_http.on("/api/reportes", HTTP_POST, handlePostMessage);
  g_http.on("/api/queue", HTTP_GET, handleQueue);
  g_http.on("/api/status", HTTP_GET, handleStatus);
  g_http.on("/api/clients", HTTP_GET, handleClients);
  g_http.on("/api/cache/reportes", HTTP_GET, handleCache);
  g_http.onNotFound(handleNotFound);

  g_http.begin();
  g_ws.begin();
  g_ws.onEvent(onWsEvent);

  // El downlink MQTT se difunde a los buscadores por WebSocket.
  mqtt::set_downlink([](const String&, const String& payload) { broadcast_raw(payload); });

  Serial.printf("[WEB] http://%s/  |  ws://%s:81\n", wifi_ap::ap_ip().c_str(),
                wifi_ap::ap_ip().c_str());
}

void loop() {
  g_http.handleClient();
  g_ws.loop();
}

void broadcast_raw(const String& json) {
  String copy = json;
  g_ws.broadcastTXT(copy);
}

}  // namespace web
