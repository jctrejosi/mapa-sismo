import type { TipoPendiente } from '../offline'
import { emitSos, getEmergency, startEmergency } from './sosBeacon'
import { posicionActual } from './ubicacion'

/**
 * Un reporte que no se pudo enviar (sin red) activa el protocolo de alerta:
 *
 *   - la app entra en modo de alerta (banner rojo, visible para el usuario);
 *   - emite la señal por BLE (teléfonos cercanos, sin red);
 *   - la guarda en el nodo ESP32 si hay una red "sismico" cerca;
 *   - viaja con `path` y `payload` para que el cartero del nodo la suba al
 *     backend cuando alguien tenga internet.
 *
 * Así el reporte no se queda mudo en el teléfono: sale a buscar ayuda.
 */

const ETIQUETA: Record<TipoPendiente, string> = {
  sector: 'Sector afectado',
  necesidad: 'Necesidad urgente',
  dano: 'Daños en estructura',
}

/** Endpoint del backend al que corresponde cada tipo (lo usa el cartero). */
const RUTA: Record<TipoPendiente, string> = {
  sector: '/sectores',
  necesidad: '/necesidades',
  dano: '/danos',
}

/** El nodo no transporta imágenes: no caben y no son la prioridad. */
function sinImagen(body: Record<string, any>): Record<string, unknown> {
  const { imagen, ...resto } = body
  void imagen
  return resto
}

export function alertarReporteOffline(
  tipo: TipoPendiente,
  body: Record<string, any>,
  tempId?: number,
): void {
  const texto = String(body.descripcion || body.nombre || '').trim()
  const descripcion = (texto || 'Reporte guardado sin conexión').slice(0, 140)

  void (async () => {
    // Si el reporte ya trae coordenadas se usan; si no, se piden al GPS sin
    // bloquear: la señal debe salir aunque la ubicación no esté lista.
    const propias =
      typeof body.lat === 'number' && typeof body.lng === 'number'
        ? { lat: body.lat, lng: body.lng }
        : await posicionActual(2500)

    const mensaje = {
      // Id estable: el mismo mensaje por BLE y por el nodo se ve una sola vez, y
      // permite reemitirlo con la ubicación cuando el GPS la resuelve tarde.
      id: tempId
        ? `offline-${tempId}`
        : `offline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      tipo: ETIQUETA[tipo],
      descripcion,
      lat: propias?.lat,
      lng: propias?.lng,
      path: RUTA[tipo],
      payload: sinImagen(body),
    }

    // El primer reporte arranca el protocolo (banner + baliza). Los siguientes
    // se emiten igual, para que cada uno llegue a los dispositivos cercanos.
    if (getEmergency().state === 'active') void emitSos(mensaje)
    else void startEmergency(mensaje)

    // El GPS a veces tarda más que el timeout corto de arriba (o se pierde la
    // señal justo entonces). Si salió sin ubicación, se sigue intentando en
    // segundo plano y, cuando hay posición, se reemite la MISMA señal (mismo
    // id): el buscador fusiona la nueva coordenada en la alerta que ya tiene.
    if (!propias) {
      void posicionActual(20_000).then((tarde) => {
        if (!tarde) return
        if (getEmergency().state !== 'active') return
        void emitSos({ ...mensaje, lat: tarde.lat, lng: tarde.lng })
      })
    }
  })()
}
