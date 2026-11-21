#pragma once

#include <Arduino.h>

// Levanta la red local "sismico" (AP) y, si hay credenciales, se asocia
// también a una red con internet (STA) sin perder el AP.
namespace wifi_ap {

void begin();
void loop();

bool sta_connected();
String sta_ip();
String ap_ip();

// Identificador estable del nodo (MAC del chip), p. ej. "a1b2c3".
String device_uid();

}  // namespace wifi_ap
