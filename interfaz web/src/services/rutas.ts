import { request } from '../api/client'
import type { Punto, RutaCalculada } from '../cercania'

/**
 * Distancia y tiempo POR CALLES hasta varios lugares, calculados por OSRM en el servidor.
 *
 * La posición viaja en el cuerpo de un POST (no en la URL) para que no quede en registros de acceso, y
 * el servidor no la guarda. Si no hay conexión, OSRM no está configurado o no responde a tiempo, devuelve
 * `null` y quien llama sigue con el orden en línea recta: esto es una mejora, nunca un requisito.
 */
const TIEMPO_MAXIMO_MS = 4_000

export async function consultarRutas(
  origen: Punto,
  destinos: { id: string | number; lat: number; lng: number }[],
): Promise<RutaCalculada[] | null> {
  if (destinos.length === 0 || navigator.onLine === false) return null
  try {
    const respuesta = await Promise.race([
      request<{ resultados?: RutaCalculada[] }>('/rutas/cercanos', {
        method: 'POST',
        body: { origen: { lat: origen.lat, lng: origen.lng }, destinos },
        admin: false,
      }),
      new Promise<null>(resolver => setTimeout(() => resolver(null), TIEMPO_MAXIMO_MS)),
    ])
    return Array.isArray(respuesta?.resultados) ? respuesta.resultados : null
  } catch {
    return null
  }
}
