/**
 * Comprobación del micrófono antes de entrar al modo voz.
 *
 * Abre el micrófono un instante (lo que dispara el diálogo de permiso del sistema,
 * en Android y en iPhone) y lo suelta. Así, si algo falla, la persona recibe un mensaje
 * que dice QUÉ pasa y dónde arreglarlo, en lugar de un «activa el micrófono» genérico.
 *
 * No depende de Capacitor: solo de `navigator.mediaDevices`, para poder probarlo en Node.
 */

export type SondeoMicrofono = { ok: true } | { ok: false; mensaje: string }

/** Mensaje claro según el error de `getUserMedia` (`DOMException.name`). */
export function mensajeErrorMicrofono(nombre: string | undefined): string {
  switch (nombre) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'El teléfono no dejó usar el micrófono a la app. Actívalo en Ajustes → Apps → Monitor sísmico → Permisos → Micrófono, o escribe tu mensaje.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No encuentro un micrófono en este teléfono. Escribe tu mensaje.'
    case 'NotReadableError':
    case 'AbortError':
      return 'El micrófono está ocupado por otra app (una llamada o una grabadora). Ciérrala e inténtalo de nuevo, o escribe tu mensaje.'
    default:
      return 'No pude abrir el micrófono. Escribe tu mensaje.'
  }
}

/** Abre y suelta el micrófono para comprobar el permiso y explicar cualquier fallo. */
export async function probarMicrofono(): Promise<SondeoMicrofono> {
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
  if (!media?.getUserMedia) return { ok: false, mensaje: mensajeErrorMicrofono(undefined) }
  try {
    const stream = await media.getUserMedia({ audio: true })
    stream.getTracks().forEach(t => t.stop())
    return { ok: true }
  } catch (e) {
    return { ok: false, mensaje: mensajeErrorMicrofono((e as { name?: string })?.name) }
  }
}
