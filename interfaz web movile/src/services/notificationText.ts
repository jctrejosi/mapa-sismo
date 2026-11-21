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

/**
 * Cuerpo FIJO por tipo. El texto de la mayoría de eventos lo escribe cualquier persona (el tipo de
 * necesidad, el título de una noticia, el nombre de un voluntario) y `/api/events` es público: si se
 * mostrara tal cual, cualquiera podría mandar «Evacuar ya…» como notificación con sonido a todos los
 * teléfonos, o dejar un teléfono o una cédula a la vista en la pantalla de bloqueo. Por eso la bandeja
 * del sistema solo avisa QUE hay algo nuevo; el detalle se lee dentro de la app.
 */
const CUERPOS_FIJOS: Record<string, string> = {
  necesidad: 'hay una nueva solicitud de ayuda. Ábrela en la app.',
  ofrecimiento: 'hay un nuevo ofrecimiento de ayuda. Ábrelo en la app.',
  mascota: 'hay un reporte de mascota. Míralo en la app.',
  noticia: 'hay una noticia nueva. Léela en la app.',
  vivienda: 'hay una vivienda disponible. Revísala en la app.',
  dano: 'hay un nuevo reporte de daño. Ábrelo en la app.',
  centro: 'hay novedades en un centro de acopio. Míralas en la app.',
  sector: 'se actualizó un sector. Míralo en la app.',
}
const CUERPO_POR_DEFECTO = 'hay una novedad. Ábrela en la app.'

/** Solo estos tipos los genera el sistema (no una persona), así que su mensaje es seguro de mostrar. */
const MENSAJE_PROPIO_DEL_SISTEMA = new Set(['co2_alerta'])

export function systemBody(n: { type: string; mensaje: string; ciudad: string | null }): string {
  if (MENSAJE_PROPIO_DEL_SISTEMA.has(n.type)) {
    const texto = n.ciudad ? `${n.ciudad}: ${n.mensaje}` : n.mensaje
    return texto.length <= MAX_CUERPO ? texto : `${texto.slice(0, MAX_CUERPO - 1)}…`
  }
  const fijo = CUERPOS_FIJOS[n.type] ?? CUERPO_POR_DEFECTO
  return n.ciudad ? `${n.ciudad}: ${fijo}` : `${fijo[0].toUpperCase()}${fijo.slice(1)}`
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
