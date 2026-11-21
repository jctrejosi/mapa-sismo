// Nodo de emergencia "sismico".
//
// Flujo:
//   1. Levanta la red WiFi "sismico" (AP propio, sin internet).
//   2. Los teléfonos con la APK se conectan y hablan con http://192.168.4.1.
//   3. Todo mensaje (SOS / reporte) se guarda en LittleFS antes de responder:
//      si el teléfono se va o el nodo se reinicia, el mensaje no se pierde.
//   4. Un buscador conectado recibe la alerta por WebSocket al instante y, si
//      llegó tarde, la recupera con GET /api/sos.
//   5. Cuando hay STA con internet (o broker MQTT), el puente vacía la cola
//      hacia el backend sin duplicar (idempotencia por id).

#include <Arduino.h>
#include <ArduinoOTA.h>

#include "app_config.h"
#include "mqtt/client.h"
#include "net/bridge.h"
#include "net/web.h"
#include "net/wifi_ap.h"
#include "store/queue.h"

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("[NODO] arrancando red local de emergencia");
  Serial.printf("[NODO] version %s\n", FIRMWARE_VER);

  queue::begin();     // monta LittleFS y recupera la cola
  wifi_ap::begin();   // AP "sismico" (+ STA opcional)
  web::begin();       // HTTP :80 y WebSocket :81
  mqtt::begin();      // broker opcional
  bridge::begin();    // puente cola -> backend

  ArduinoOTA.setHostname(DEVICE_HOSTNAME);
  ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.onStart([]() { Serial.println("[OTA] actualizando..."); });
  ArduinoOTA.onEnd([]() { Serial.println("[OTA] listo, reiniciando"); });
  ArduinoOTA.begin();

  Serial.printf("[NODO] listo. Red: %s | http://%s\n", AP_SSID, wifi_ap::ap_ip().c_str());
}

void loop() {
  wifi_ap::loop();
  web::loop();
  mqtt::loop();
  bridge::tick();
  ArduinoOTA.handle();
  delay(2);
}
