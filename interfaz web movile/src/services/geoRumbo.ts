/**
 * Distancia y rumbo entre dos puntos, para la alerta de cercanía:
 * la app le dice al buscador hacia dónde está el dispositivo que pide ayuda.
 */

export interface Punto {
  lat: number
  lng: number
}

const RAD = Math.PI / 180
const TIERRA_M = 6_371_000

/**
 * Distancia en metros (Haversine) y rumbo inicial en grados desde el norte
 * geográfico (0 = norte, 90 = este), en sentido horario.
 */
export function distanciaYRumbo(desde: Punto, hasta: Punto): { metros: number; grados: number } {
  const dLat = (hasta.lat - desde.lat) * RAD
  const dLng = (hasta.lng - desde.lng) * RAD
  const lat1 = desde.lat * RAD
  const lat2 = hasta.lat * RAD

  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  const metros = 2 * TIERRA_M * Math.asin(Math.min(1, Math.sqrt(a)))

  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  const grados = (Math.atan2(y, x) / RAD + 360) % 360

  return { metros, grados }
}

const NOMBRES = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste']
const SIGLAS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']

/** Punto cardinal de un rumbo: «noreste» o «NE». */
export function cardinal(grados: number, sigla = false): string {
  const i = Math.round(((grados % 360) + 360) % 360 / 45) % 8
  return sigla ? SIGLAS[i] : NOMBRES[i]
}

/** «85 m», «1,2 km»: formato corto para la alerta. */
export function distanciaLegible(metros: number): string {
  if (metros < 1000) {
    // A menos de 100 m redondear a 5 m evita el temblor del GPS.
    const paso = metros < 100 ? 5 : 10
    return `${Math.max(paso, Math.round(metros / paso) * paso)} m`
  }
  return `${(metros / 1000).toFixed(1).replace('.', ',')} km`
}

/** Lectura del RSSI de Bluetooth cuando el otro equipo no comparte coordenadas. */
export function lecturaSenal(rssi: number): { texto: string; detalle: string } {
  if (rssi >= -55) return { texto: 'Señal muy fuerte', detalle: 'Está a pocos metros de ti.' }
  if (rssi >= -70) return { texto: 'Señal buena', detalle: 'Probablemente en la misma cuadra o edificio.' }
  if (rssi >= -85) return { texto: 'Señal débil', detalle: 'Camina en distintas direcciones y fíjate si sube.' }
  return { texto: 'Señal muy débil', detalle: 'Está lejos o hay obstáculos de por medio.' }
}
