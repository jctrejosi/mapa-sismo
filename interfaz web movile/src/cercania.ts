/**
 * Orden «lo más cercano a mí primero».
 *
 * Dos niveles de precisión, para que la app funcione siempre:
 *  1. Línea recta (fórmula de Haversine): inmediata, sin red, vale sin conexión.
 *  2. Distancia y tiempo POR CALLES, que calcula el motor OSRM en el servidor
 *     (`POST /api/rutas/cercanos`). Solo se pide para los primeros candidatos y, si OSRM no
 *     responde o no cubre esa zona, el orden en línea recta se conserva.
 *
 * Es puro (sin red ni React) para poder probarlo en Node.
 */

export interface Punto {
  lat: number
  lng: number
}

export interface Cercano<T> {
  item: T
  /** Metros hasta el elemento: por calles si `porCalles`, en línea recta si no; null sin posición. */
  metros: number | null
  /** Segundos en coche; solo si se calculó por calles. */
  segundos: number | null
  porCalles: boolean
}

/** Resultado de OSRM para un destino (mismo `id` que se envió). */
export interface RutaCalculada {
  id: string | number
  metros: number | null
  segundos: number | null
}

const RADIO_TIERRA_M = 6_371_008.8

const esPunto = (p: Punto | null | undefined): p is Punto =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng)

/** Distancia en línea recta entre dos coordenadas, en metros (Haversine). */
export function distanciaMetros(a: Punto, b: Punto): number {
  const rad = (g: number) => (g * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * RADIO_TIERRA_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Ordena del más cercano al más lejano en línea recta. Lo que no tiene posición válida va al final,
 * conservando su orden relativo. No modifica la lista recibida.
 */
export function ordenarPorCercania<T>(items: readonly T[], origen: Punto, posDe: (t: T) => Punto | null): Cercano<T>[] {
  const conPos: Cercano<T>[] = []
  const sinPos: Cercano<T>[] = []
  for (const item of items) {
    const p = posDe(item)
    if (esPunto(p)) conPos.push({ item, metros: distanciaMetros(origen, p), segundos: null, porCalles: false })
    else sinPos.push({ item, metros: null, segundos: null, porCalles: false })
  }
  conPos.sort((x, y) => (x.metros as number) - (y.metros as number))
  return [...conPos, ...sinPos]
}

/**
 * Los primeros `max` lugares distintos para pedirle a OSRM. Varios reportes comparten sector: se
 * consulta cada lugar una sola vez (`idDe` devuelve el identificador del lugar).
 */
export function destinosParaRutas<T>(
  ordenados: readonly Cercano<T>[],
  max: number,
  posDe: (t: T) => Punto | null,
  idDe: (t: T) => string | number,
): { id: string | number; lat: number; lng: number }[] {
  const vistos = new Set<string | number>()
  const destinos: { id: string | number; lat: number; lng: number }[] = []
  for (const c of ordenados) {
    if (destinos.length >= max) break
    const id = idDe(c.item)
    const p = posDe(c.item)
    if (vistos.has(id) || !esPunto(p)) continue
    vistos.add(id)
    destinos.push({ id, lat: p.lat, lng: p.lng })
  }
  return destinos
}

/**
 * Aplica las distancias por calles de OSRM y reordena: primero lo que tiene ruta, por tiempo; después
 * lo demás (sin ruta o fuera de lo consultado), en su orden en línea recta.
 */
export function mejorarConRutas<T>(
  ordenados: readonly Cercano<T>[],
  rutas: readonly RutaCalculada[],
  idDe: (t: T) => string | number,
): Cercano<T>[] {
  const porId = new Map<string | number, RutaCalculada>()
  for (const r of rutas) if (r.metros !== null && r.segundos !== null) porId.set(r.id, r)

  const conRuta: Cercano<T>[] = []
  const resto: Cercano<T>[] = []
  for (const c of ordenados) {
    const r = porId.get(idDe(c.item))
    if (r) conRuta.push({ item: c.item, metros: r.metros, segundos: r.segundos, porCalles: true })
    else resto.push(c)
  }
  conRuta.sort((x, y) => (x.segundos as number) - (y.segundos as number) || (x.metros as number) - (y.metros as number))
  return [...conRuta, ...resto]
}

/**
 * ¿Vale la pena usar esta nueva posición del GPS? El GPS «tiembla» unos metros incluso quieto:
 * actualizar por cada lectura gasta batería y redibuja el mapa sin motivo. Cuenta si es la primera, si
 * pasó al menos el intervalo mínimo Y se movió lo suficiente, o si pasó un minuto (para refrescar la
 * precisión). En modo ahorro los umbrales son mayores.
 */
export function cambioSignificativo(prev: Punto | null, next: Punto, msDesdeUltimo: number, ahorro: boolean): boolean {
  if (!prev) return true
  const minMs = ahorro ? 30_000 : 5_000
  const minMetros = ahorro ? 50 : 10
  if (msDesdeUltimo >= 60_000) return true
  return msDesdeUltimo >= minMs && distanciaMetros(prev, next) >= minMetros
}

/** «850 m», «1,2 km», «12 km». */
export function formatearDistancia(metros: number): string {
  if (metros < 1000) return `${Math.round(metros / 10) * 10} m`
  const km = metros / 1000
  if (km >= 9.95) return `${Math.round(km)} km`
  return `${km.toFixed(1).replace('.', ',')} km`
}

/** «6 min», «1 h», «1 h 5 min». */
export function formatearDuracion(segundos: number): string {
  const min = Math.max(1, Math.round(segundos / 60))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}
