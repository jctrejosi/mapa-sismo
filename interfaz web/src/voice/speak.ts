/**
 * Respuestas habladas de Sísmico con la síntesis de voz del navegador
 * (Web Speech API). No necesita servicios externos.
 */

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

function pickSpanishVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices()
  return (
    voices.find(v => v.lang.toLowerCase() === 'es-co') ??
    voices.find(v => v.lang.toLowerCase().startsWith('es-') && /female|mujer|sabina|helena|paulina|monica/i.test(v.name)) ??
    voices.find(v => v.lang.toLowerCase().startsWith('es'))
  )
}

/** Quita emojis y marcas de formato que la voz leería mal. */
function cleanForSpeech(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[*_#`>~]/g, '')
    .replace(/https?:\/\/\S+/g, 'el enlace')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Lee el texto en voz alta; la promesa se resuelve al terminar (o si falla). */
export function speak(text: string): Promise<void> {
  const clean = cleanForSpeech(text)
  if (!canSpeak() || !clean) return Promise.resolve()
  window.speechSynthesis.cancel()
  return new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(clean)
    utterance.lang = 'es-CO'
    const voice = pickSpanishVoice()
    if (voice) utterance.voice = voice
    utterance.onend = () => resolve()
    utterance.onerror = () => resolve()
    window.speechSynthesis.speak(utterance)
  })
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel()
}
