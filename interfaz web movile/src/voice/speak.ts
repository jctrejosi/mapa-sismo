/**
 * Respuestas habladas de Sísmico.
 *
 * En la app (Android/iOS) habla el motor de voz nativo del teléfono
 * (`@capacitor-community/text-to-speech`): es el más fiable, porque la síntesis
 * del navegador (`speechSynthesis`) no siempre funciona dentro del WebView. Si
 * el teléfono no tiene voz en español o el motor falla, se usa la del navegador.
 *
 * Todo es «best effort»: si nada puede hablar, la promesa se resuelve igual y el
 * texto queda escrito en el chat.
 */
import { Capacitor } from '@capacitor/core'
import { TextToSpeech } from '@capacitor-community/text-to-speech'
import { cleanForSpeech } from './speechText'

/** Se prueban en orden: el motor del teléfono puede no traer es-CO pero sí otro español. */
const IDIOMAS = ['es-CO', 'es-US', 'es-MX', 'es-ES']

let idiomaNativo: string | null | undefined // undefined: sin comprobar; null: ninguno disponible
/** Cada `stopSpeaking()` invalida las locuciones en curso (para no reintentarlas). */
let generacion = 0

export function canSpeak(): boolean {
  return Capacitor.isNativePlatform() || (typeof window !== 'undefined' && 'speechSynthesis' in window)
}

async function elegirIdiomaNativo(): Promise<string | null> {
  if (idiomaNativo !== undefined) return idiomaNativo
  for (const lang of IDIOMAS) {
    try {
      if ((await TextToSpeech.isLanguageSupported({ lang })).supported) { idiomaNativo = lang; return lang }
    } catch { /* sin motor de voz: se prueba la del navegador */ }
  }
  idiomaNativo = null
  return null
}

function vozDelNavegador(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices()
  return (
    voices.find(v => v.lang.toLowerCase() === 'es-co') ??
    voices.find(v => v.lang.toLowerCase().startsWith('es-') && /female|mujer|sabina|helena|paulina|monica/i.test(v.name)) ??
    voices.find(v => v.lang.toLowerCase().startsWith('es'))
  )
}

function hablarConElNavegador(clean: string): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return Promise.resolve()
  window.speechSynthesis.cancel()
  return new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(clean)
    utterance.lang = 'es-CO'
    const voice = vozDelNavegador()
    if (voice) utterance.voice = voice
    utterance.onend = () => resolve()
    utterance.onerror = () => resolve()
    window.speechSynthesis.speak(utterance)
  })
}

/** Lee el texto en voz alta; la promesa se resuelve al terminar, al interrumpirla o si falla. */
export async function speak(text: string): Promise<void> {
  const clean = cleanForSpeech(text)
  if (!clean) return
  const mia = ++generacion

  if (Capacitor.isNativePlatform()) {
    const lang = await elegirIdiomaNativo()
    if (mia !== generacion) return
    if (lang) {
      try {
        await TextToSpeech.speak({ text: clean, lang, rate: 1.0, pitch: 1.0, volume: 1.0 })
        return
      } catch {
        // Interrumpida por la persona: no se reintenta. Si falló de verdad, se prueba la del navegador.
        if (mia !== generacion) return
      }
    }
  }
  if (mia !== generacion) return
  await hablarConElNavegador(clean)
}

export function stopSpeaking(): void {
  generacion++
  if (Capacitor.isNativePlatform()) TextToSpeech.stop().catch(() => { /* no estaba hablando */ })
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
}
