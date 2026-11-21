import { Geolocation } from '@capacitor/geolocation'

export interface Posicion {
  lat: number
  lng: number
}

/**
 * Última posición conocida del teléfono, sin bloquear la emisión más de
 * `timeoutMs`. En una emergencia la señal debe salir ya: si el GPS no
 * responde a tiempo se emite sin coordenadas (la búsqueda por RSSI sigue
 * sirviendo).
 */
export async function posicionActual(timeoutMs = 3000): Promise<Posicion | null> {
  try {
    const result = await Promise.race([
      Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 60_000,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ])

    if (!result) return null
    const { latitude, longitude } = result.coords
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
    return { lat: latitude, lng: longitude }
  } catch {
    return null
  }
}
