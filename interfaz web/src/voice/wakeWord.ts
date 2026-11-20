/**
 * Detección de la palabra de activación ("ayuda") en un texto transcrito.
 *
 * Acepta variantes habituales: "ayuda", "ayúdame", "ayúdenme", "ayúdeme".
 * Si la persona dijo algo más en la misma frase ("ayuda, necesito agua"),
 * `hasRequest` es true y la frase completa se puede enviar como mensaje.
 */

const WAKE_WORD = /\bayud(a|ame|enme|eme)\b/

/** Frases que Whisper "alucina" con ruido o silencio; se descartan. */
const HALLUCINATIONS = [
  'gracias por ver',
  'subtitulos realizados por',
  'suscribete',
  'amara org',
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

export function detectWakeWord(text: string): WakeWordResult {
  const norm = normalizeSpeech(text)
  if (!WAKE_WORD.test(norm)) return { detected: false, hasRequest: false }
  const rest = norm.replace(WAKE_WORD, ' ').replace(/\b(por favor|anay|hola|oye)\b/g, ' ').trim()
  return { detected: true, hasRequest: rest.split(' ').filter(Boolean).length >= 2 }
}
