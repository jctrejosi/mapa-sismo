#pragma once

#include <Arduino.h>

// HTTP (puerto 80) + WebSocket (puerto 81) del nodo "sismico".
//
//   POST /api/sos            encola y difunde un SOS (cuerpo JSON)
//   GET  /api/sos            últimos mensajes  ?since=<ts>&limit=<n>
//   POST /api/sos/ack        {"id":"..."} el buscador confirma que lo atendió
//   POST /api/reportes       encola un reporte offline (idempotente por "id")
//   GET  /api/queue          estado de la cola
//   GET  /api/status         estado del nodo y de la red
//   GET  /api/clients        dispositivos asociados al AP (MAC + RSSI)
//   GET  /api/cache/reportes snapshot de /api/public/reportes
//   GET  /                   portal cautivo con el estado del nodo
namespace web {

void begin();
void loop();

void broadcast_raw(const String& json);

}  // namespace web
