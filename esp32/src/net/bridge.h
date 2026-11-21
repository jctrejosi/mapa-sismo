#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

// Puente entre la red local "sismico" y el mundo: saca los mensajes de la cola
// persistente hacia el backend (HTTP) o hacia el broker MQTT cuando hay
// conectividad, y cachea /api/public/reportes para servirlo sin internet.
namespace bridge {

void begin();
void tick();
void notify();  // llamado al encolar: intenta enviar de inmediato

void refresh_cache(bool force);
String cache_json();  // contenido del último snapshot (o "{}")

}  // namespace bridge
