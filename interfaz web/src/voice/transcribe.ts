import { API_URL, ApiError } from '../api/client'
import { transcribirLocal, vozLocalDescargada } from './vozLocal'

/** Motor que transcribió la frase: Groq (nube), Paimon (servidor) o Vosk en el dispositivo (sin red). */
export type SttProvider = 'groq' | 'paimon' | 'local'

export interface Transcription {
  text: string
  provider: SttProvider | null
  /** Solo sin red: lo que dijo el detector de «ayuda» del dispositivo. */
  wake?: { detected: boolean; hasRequest: boolean }
}

/** Sin red: transcribe en el dispositivo si el modelo ya se descargó alguna vez. */
async function transcribeOffline(audio: Blob): Promise<Transcription> {
  if (!(await vozLocalDescargada())) {
    throw new ApiError('sin conexión, y la voz sin internet aún no está descargada: actívala una vez con internet', 0)
  }
  const r = await transcribirLocal(audio)
  return { text: r.texto, provider: 'local', wake: { detected: r.ayuda, hasRequest: r.conPeticion } }
}

/**
 * Sube una frase grabada al backend, que la transcribe con Groq o, de respaldo, con Paimon.
 * Sin red (o si el servidor no responde) se transcribe en el dispositivo con Vosk.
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
