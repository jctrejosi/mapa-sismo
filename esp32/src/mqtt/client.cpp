#include "client.h"

#include <PubSubClient.h>
#include <WiFi.h>

#include "app_config.h"

namespace {

WiFiClient g_net;
PubSubClient g_client(g_net);

void (*g_downlink)(const String&, const String&) = nullptr;

unsigned long g_last_try = 0;
constexpr unsigned long RETRY_MS = 5000;
String g_client_id;

void onMessage(char* topic, byte* payload, unsigned int length) {
  String body;
  body.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) body += (char)payload[i];
  Serial.printf("[MQTT] <- %s (%u B)\n", topic, length);
  if (g_downlink) g_downlink(String(topic), body);
}

bool reconnect() {
  if (!mqtt::configured()) return false;
  if (g_client.connected()) return true;
  if (WiFi.status() != WL_CONNECTED) return false;
  if (millis() - g_last_try < RETRY_MS) return false;
  g_last_try = millis();

  // Last will: si el nodo desaparece, el broker lo publica.
  const String willTopic = String(MQTT_PREFIX) + "/status";
  if (!g_client.connect(g_client_id.c_str(), nullptr, nullptr, willTopic.c_str(), 0,
                        true, "offline")) {
    Serial.printf("[MQTT] conexión fallida (estado %d)\n", g_client.state());
    return false;
  }

  g_client.subscribe((String(MQTT_PREFIX) + "/downlink/#").c_str());
  g_client.publish(willTopic.c_str(), "online", true);
  Serial.println("[MQTT] conectado");
  return true;
}

}  // namespace

namespace mqtt {

void begin() {
  if (!configured()) {
    Serial.println("[MQTT] deshabilitado (MQTT_HOST vacío): se usará HTTP");
    return;
  }
  char id[24];
  snprintf(id, sizeof(id), "sismico-%08lX", (unsigned long)ESP.getEfuseMac());
  g_client_id = String(id);

  g_client.setServer(MQTT_HOST, MQTT_PORT);
  g_client.setCallback(onMessage);
  g_client.setBufferSize(1024);
}

void loop() {
  if (!configured()) return;
  if (!g_client.connected()) reconnect();
  if (g_client.connected()) g_client.loop();
}

bool configured() { return strlen(MQTT_HOST) > 0; }

bool connected() { return configured() && g_client.connected(); }

bool publish_json(const char* subtopic, const String& json) {
  if (!connected()) return false;
  const String topic = String(MQTT_PREFIX) + "/" + subtopic;
  return g_client.publish(topic.c_str(), json.c_str());
}

void set_downlink(void (*cb)(const String&, const String&)) { g_downlink = cb; }

}  // namespace mqtt
