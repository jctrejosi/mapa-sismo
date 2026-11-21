/**
 * Voz a texto con el reconocedor que trae el teléfono (Android: Google; iOS: Apple),
 * vía @capacitor-community/speech-recognition. Solo en la APK/app iOS, no en el navegador.
 *
 * Sin datos funciona si el teléfono tiene el español descargado para uso sin conexión
 * (Android: Ajustes → Google → Voz → Reconocimiento de voz sin conexión). Si no, el
 * reconocedor falla con "Network error" y se le explica a la persona cómo activarlo.
 */
import { Capacitor } from '@capacitor/core'
import { SpeechRecognition } from '@capacitor-community/speech-recognition'

// shortcut: idioma fijo es-CO; si en pruebas sin datos falla, probar 'es-US' o 'es-ES'
// (el paquete sin conexión que tenga descargado el teléfono).
const IDIOMA = 'es-CO'
const SIN_PERMISO = 'sin-permiso'

export async function vozDisponible(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    return (await SpeechRecognition.available()).available
  } catch {
    return false
  }
}

/**
 * Escucha una frase y devuelve el texto. En Android termina sola al callar;
 * en iOS hay que llamar a `detenerEscucha()` (segundo toque del micrófono).
 */
export async function escuchar(): Promise<string> {
  let p = await SpeechRecognition.checkPermissions()
  if (p.speechRecognition !== 'granted') p = await SpeechRecognition.requestPermissions()
  if (p.speechRecognition !== 'granted') throw new Error(SIN_PERMISO)
  const { matches } = await SpeechRecognition.start({ language: IDIOMA, maxResults: 1, partialResults: false, popup: false })
  return matches?.[0]?.trim() ?? ''
}

export function detenerEscucha(): void {
  SpeechRecognition.stop().catch(() => { /* ya se había detenido */ })
}

/** Mensaje claro para la persona según el error del reconocedor (textos del plugin en inglés). */
export function mensajeErrorVoz(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (m === SIN_PERMISO || /permission/i.test(m)) {
    return 'Necesito permiso de micrófono para escucharte. Actívalo en los ajustes de la app, o escribe tu mensaje.'
  }
  if (/network|server/i.test(m)) {
    return 'Sin internet, tu teléfono necesita el español descargado para entender la voz. En Android: Ajustes → Google → Voz → ' +
      'Reconocimiento de voz sin conexión → Español. Mientras tanto, escribe tu mensaje.'
  }
  if (/no match|no speech|understand/i.test(m)) return 'No te entendí. Toca el micrófono e intenta de nuevo, o escríbelo.'
  return 'No pude usar el micrófono. Escribe tu mensaje.'
}
