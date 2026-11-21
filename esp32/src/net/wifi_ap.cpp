#include "wifi_ap.h"

#include <DNSServer.h>
#include <ESPmDNS.h>
#include <WiFi.h>
#include <time.h>

#include "app_config.h"

namespace {

DNSServer g_dns;
bool g_ap_ready = false;
bool g_was_sta_connected = false;
unsigned long g_last_sta_log = 0;

void startSta() {
  if (strlen(STA_SSID) == 0) return;
  WiFi.begin(STA_SSID, STA_PASSWORD);
  Serial.printf("[WIFI] asociando a '%s' (el AP sigue activo)\n", STA_SSID);
}

}  // namespace

namespace wifi_ap {

void begin() {
  WiFi.persistent(false);
  WiFi.setSleep(false);
  WiFi.setHostname(DEVICE_HOSTNAME);
  WiFi.setAutoReconnect(true);

  // AP + STA a la vez: la red local existe siempre, con o sin internet.
  WiFi.mode(WIFI_AP_STA);

  const IPAddress ip(AP_IP);
  const IPAddress gateway(AP_GATEWAY);
  const IPAddress subnet(AP_SUBNET);
  WiFi.softAPConfig(ip, gateway, subnet);

  g_ap_ready = WiFi.softAP(AP_SSID, AP_PASSWORD, AP_CHANNEL, AP_HIDDEN, AP_MAX_CONN);
  WiFi.softAPsetHostname(DEVICE_HOSTNAME);

  if (!g_ap_ready) {
    Serial.println("[WIFI] ERROR: no se pudo crear el AP");
    return;
  }

  // DNS cautivo: cualquier dominio resuelve al nodo, así el teléfono detecta la
  // red y muestra el portal en lugar de quedarse "sin internet".
  g_dns.setErrorReplyCode(DNSReplyCode::NoError);
  g_dns.start(53, "*", ip);

  if (MDNS.begin(DEVICE_HOSTNAME)) {
    MDNS.addService("http", "tcp", 80);
    Serial.printf("[WIFI] mDNS: http://%s.local\n", DEVICE_HOSTNAME);
  }

  Serial.printf("[WIFI] AP '%s' arriba -> http://%s\n", AP_SSID,
                WiFi.softAPIP().toString().c_str());

  startSta();
}

void loop() {
  if (g_ap_ready) g_dns.processNextRequest();

  if (strlen(STA_SSID) == 0) return;

  const bool connected = (WiFi.status() == WL_CONNECTED);
  if (connected && !g_was_sta_connected) {
    Serial.printf("[WIFI] STA conectado: %s\n", WiFi.localIP().toString().c_str());
    // Hora real para los timestamps del nodo (los mensajes usan la del cliente).
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  } else if (!connected && g_was_sta_connected) {
    Serial.println("[WIFI] STA perdido; seguimos sirviendo la red local");
  }
  g_was_sta_connected = connected;

  // Reconexión manual por si la automática no dispara.
  if (!connected && millis() - g_last_sta_log > 30000) {
    g_last_sta_log = millis();
    WiFi.reconnect();
  }
}

bool sta_connected() { return WiFi.status() == WL_CONNECTED; }

String sta_ip() {
  return WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String();
}

String ap_ip() { return WiFi.softAPIP().toString(); }

String device_uid() {
  char buf[16];
  const uint64_t mac = ESP.getEfuseMac();
  snprintf(buf, sizeof(buf), "%04X%04X", (uint16_t)(mac >> 32), (uint16_t)mac);
  return String(buf);
}

}  // namespace wifi_ap
