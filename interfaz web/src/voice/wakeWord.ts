/**
 * Detección de la palabra de activación ("ayuda") en un texto transcrito.
 *
 * Acepta variantes habituales: "ayuda", "ayúdame", "ayúdenme", "ayúdeme".
 * Si la persona dijo algo más en la misma frase ("ayuda, necesito agua"),
 * `hasRequest` es true y la frase completa se puede enviar como mensaje.
 */

const WAKE_WORD = /\b(ayud(a|ame|enme|eme|anos|ar)|alluda|sismico)\b/

/** Frases que Whisper "alucina" con ruido o silencio; se descartan. */
const HALLUCINATIONS = [
  'gracias por ver',
  'subtitulos realizados por',
  'subtitulos por',
  'suscribete',
  'amara org',
  'comunidad de amara',
]

export interface WakeWordResult {
  detected: boolean
  /** true si, además de la palabra de activación, la frase trae una petición. */
  hasRequest: boolean
}

/** Minúsculas, sin tildes ni signos de puntuación, espacios simples. */
export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** true si el texto parece ruido transcrito (vacío, muy corto o alucinación). */
export function isNoise(text: string): boolean {
  const norm = normalizeSpeech(text)
  if (norm.length < 2) return true
  return HALLUCINATIONS.some(h => norm.includes(h))
}

export type LocalCommand = 'cerrar' | 'repetir' | 'apagar_voz' | 'abrir_chat' | 'callar' | 'detener'

/**
 * «Detente» (también «detén» o «deténgase»): Sísmico deja de hablar y se APAGA el micrófono.
 * Se busca en cualquier parte de la frase porque, al interrumpir a Sísmico, la grabación puede
 * traer el final de lo que él decía ("…en la sección. Detente."). Solo cuentan esas formas
 * del imperativo: "no se detiene" o "hay que detener" son parte de un mensaje normal.
 */
const DETENER = /\b(detente|deten|detengase)\b|\bde tente\b/

/**
 * Órdenes cortas que se resuelven en el navegador sin consultar a Sísmico. Solo se
 * aceptan frases BREVES (≤ 5 palabras) para no confundir peticiones normales
 * ("necesito cerrar la llave del gas") con órdenes.
 */
const LOCAL_COMMANDS: { command: LocalCommand; pattern: RegExp }[] = [
  { command: 'apagar_voz', pattern: /\b(apaga|apagar|desactiva|desactivar|quita|quitar)\b.*\b(voz|microfono|escucha)\b/ },
  { command: 'cerrar', pattern: /^(sismico )?(cierra|cerrar|cierre)( el)?( chat)?$|^(adios|chao|hasta luego|eso es todo|gracias eso es todo)( sismico)?$/ },
  { command: 'repetir', pattern: /^(sismico )?(repite|repitelo|repetir|otra vez|no te entendi|como dijiste|que dijiste)( por favor)?$/ },
  { command: 'abrir_chat', pattern: /^(sismico )?(abre|abrir|muestra|mostrar)( el)? chat$/ },
  // Interrumpir a Sísmico mientras habla, SIN apagar el micrófono (para eso está «detente»).
  { command: 'callar', pattern: /^(sismico )?(para|pare|alto|silencio|callate|calla|espera|un momento|stop)( sismico)?( por favor)?$/ },
]

export function detectLocalCommand(text: string): LocalCommand | null {
  const norm = normalizeSpeech(text)
  if (!norm) return null
  // «Detente» va antes del límite de palabras: debe funcionar aunque la frase venga mezclada.
  if (DETENER.test(norm)) return 'detener'
  if (norm.split(' ').length > 5) return null
  return LOCAL_COMMANDS.find(c => c.pattern.test(norm))?.command ?? null
}

export function detectWakeWord(text: string): WakeWordResult {
  const norm = normalizeSpeech(text)
  if (!WAKE_WORD.test(norm)) return { detected: false, hasRequest: false }
  const rest = norm.replace(WAKE_WORD, ' ').replace(/\b(por favor|sismico|hola|oye)\b/g, ' ').trim()
  return { detected: true, hasRequest: rest.split(' ').filter(Boolean).length >= 2 }
}

/**
 * ¿Lo transcrito es el eco de la propia voz de Sísmico? (sus altavoces llegando al micrófono
 * durante una interrupción). Se considera eco si casi todas sus palabras están en lo que
 * Sísmico estaba diciendo.
 */
export function isEchoOf(heard: string, spoken: string): boolean {
  const words = normalizeSpeech(heard).split(' ').filter(w => w.length > 2)
  if (words.length < 3) return false
  const said = new Set(normalizeSpeech(spoken).split(' '))
  const repeated = words.filter(w => said.has(w)).length
  return repeated / words.length >= 0.8
}
