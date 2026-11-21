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

/** Lee el texto en voz alta; la promesa se resuelve al terminar (o si falla/expira). */
export function speak(text: string): Promise<void> {
  const clean = cleanForSpeech(text)
  if (!canSpeak() || !clean) return Promise.resolve()
  const synth = window.speechSynthesis
  const hadPending = synth.speaking || synth.pending
  if (hadPending) synth.cancel()

  return new Promise(resolve => {
    let settled = false
    let started = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(startWatchdog)
      clearTimeout(maxTimer)
      resolve()
    }

    // En Firefox/Linux speechSynthesis puede no disparar onstart/onend:
    // si en 2 s no empezó a hablar, liberamos el micrófono para no bloquear la voz.
    const startWatchdog = setTimeout(() => {
      if (!started) {
        synth.cancel()
        finish()
      }
    }, 2200)

    // Límite máximo de seguridad según la longitud del texto.
    const maxMs = Math.max(5000, Math.min(28000, clean.length * 110 + 3500))
    const maxTimer = setTimeout(() => {
      synth.cancel()
      finish()
    }, maxMs)

    const startSpeech = () => {
      if (settled) return
      const utterance = new SpeechSynthesisUtterance(clean)
      utterance.lang = 'es-CO'
      const voice = pickSpanishVoice()
      if (voice) utterance.voice = voice
      utterance.onstart = () => { started = true }
      utterance.onend = finish
      utterance.onerror = finish
      try {
        synth.speak(utterance)
      } catch {
        finish()
      }
    }

    // Tras cancel(), Firefox a veces descarta el siguiente speak() si es síncrono.
    if (hadPending) setTimeout(startSpeech, 60)
    else startSpeech()
  })
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel()
}
