#pragma once

#include <Arduino.h>

// Cliente MQTT del nodo. El nodo NO es broker: publica hacia un broker externo
// (el del backend) cuando hay STA con internet. Si MQTT_HOST está vacío se usa
// HTTP. La fiabilidad la da la cola en LittleFS, no QoS: el mensaje sólo sale
// de la cola cuando el publish devuelve true.
namespace mqtt {

void begin();
void loop();

bool configured();
bool connected();

bool publish_json(const char* subtopic, const String& json);

// Mensajes que llegan del broker (p. ej. "sismico/downlink/#").
void set_downlink(void (*cb)(const String& topic, const String& payload));

}  // namespace mqtt
