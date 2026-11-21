/**
 * Texto y reglas de las notificaciones que se publican en la bandeja del sistema.
 *
 * Es puro (sin Capacitor) para poder probarlo en Node. El servicio que las
 * publica de verdad está en `systemNotifications.ts`.
 */

const TITULOS: Record<string, string> = {
  co2_alerta: 'Alerta de CO₂',
  necesidad: 'Nueva solicitud de ayuda',
  ofrecimiento: 'Nuevo ofrecimiento de ayuda',
  mascota: 'Mascota reportada',
  noticia: 'Nueva noticia',
  vivienda: 'Vivienda disponible',
  dano: 'Nuevo reporte de daño',
  centro: 'Centro de acopio',
  sector: 'Sector actualizado',
}

const TITULO_POR_DEFECTO = 'Monitor sísmico'
const MAX_CUERPO = 200

/** Tipos que se quedan solo dentro de la app (avisos internos, no emergencias). */
const SOLO_EN_LA_APP = new Set(['offline'])

export function systemTitle(type: string): string {
  return TITULOS[type] ?? TITULO_POR_DEFECTO
}

export function systemBody(n: { mensaje: string; ciudad: string | null }): string {
  const texto = n.ciudad ? `${n.ciudad}: ${n.mensaje}` : n.mensaje
  return texto.length <= MAX_CUERPO ? texto : `${texto.slice(0, MAX_CUERPO - 1)}…`
}

export function shouldNotifyOutsideApp(type: string): boolean {
  return !SOLO_EN_LA_APP.has(type)
}

/**
 * Android e iOS piden un entero de 32 bits como id. Se deriva del id de la
 * notificación (FNV-1a) para que sea estable y no se repita al reintentar.
 */
export function notificationId(id: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 1) || 1
}
