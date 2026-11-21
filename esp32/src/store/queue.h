#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

// Cola persistente en LittleFS. Un archivo JSON por mensaje, así que sobrevive
// a reinicios y cortes de energía sin índice ni base de datos.
//
// Formato de archivo:  /sos/<seq:8 dígitos>_<id>.json
// Campos gestionados por el nodo:
//   seq  orden de recepción (monótono)
//   rx   epoch ms de recepción en el nodo (o millis() si aún no hay hora)
//   fwd  0 = pendiente de reenviar, 1 = enviado, 2 = fallido (agotó reintentos)
//   att  intentos de envío
namespace queue {

void begin();

// Guarda el documento (debe traer "id"). Devuelve false sólo si no pudo escribir.
bool put(JsonDocument& doc);

bool has(const char* id);
bool get(const char* id, JsonDocument& out);

// Llena `out` con los mensajes más recientes (por orden de recepción).
bool list(JsonArray& out, uint64_t sinceTs, size_t limit, bool onlySos);

// El mensaje pendiente más antiguo (fwd == 0 y att < MAX_ATTEMPTS).
bool oldest_pending(JsonDocument& out);

bool mark_forwarded(const char* id);
bool bump_attempt(const char* id);
bool remove(const char* id);

size_t total();
size_t pending();

}  // namespace queue
