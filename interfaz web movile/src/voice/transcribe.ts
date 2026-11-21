import { API_URL, ApiError } from '../api/client'
import { transcribirLocal } from './vozLocal'

/** Motor que transcribió la frase: Groq (nube), Paimon (servidor) o Vosk en el teléfono (sin red). */
export type SttProvider = 'groq' | 'paimon' | 'local'

export interface Transcription {
  text: string
  provider: SttProvider | null
}

/** Sin red: Vosk transcribe en el propio teléfono (el modelo va dentro de la APK). */
async function transcribeOffline(audio: Blob): Promise<Transcription> {
  const r = await transcribirLocal(audio)
  return { text: r.texto, provider: 'local' }
}

/**
 * Sube una frase grabada al backend, que la transcribe con Groq o, de respaldo, con Paimon.
 * Es el mismo resultado en cualquier teléfono, a diferencia del reconocedor del sistema, que
 * depende de los servicios de Google o de Apple instalados. Sin red (o si el servidor no
 * responde) se transcribe en el teléfono con Vosk.
 */
export async function transcribeAudio(audio: Blob): Promise<Transcription> {
  if (navigator.onLine === false) return transcribeOffline(audio)
  const form = new FormData()
  form.append('audio', audio, 'voz.wav')

  let res: Response
  try {
    res = await fetch(`${API_URL}/voz/transcribir`, { method: 'POST', body: form })
  } catch {
    return transcribeOffline(audio)
  }
  // Servidor caído o el service worker devolvió "Sin conexión" (502/503/504).
  if (res.status >= 502 && res.status <= 504) return transcribeOffline(audio)
  const data = (await res.json().catch(() => null)) as { text?: string; provider?: string; message?: string } | null
  if (!res.ok) {
    throw new ApiError(data?.message ?? `Error del servicio de voz (${res.status})`, res.status)
  }
  const provider = data?.provider === 'groq' || data?.provider === 'paimon' ? data.provider : null
  return { text: (data?.text ?? '').trim(), provider }
}
