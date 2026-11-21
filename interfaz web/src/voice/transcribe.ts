import { API_URL, ApiError } from '../api/client'

/** Motor que transcribió la frase: Groq (nube) o Paimon (local, respaldo). */
export type SttProvider = 'groq' | 'paimon'

export interface Transcription {
  text: string
  provider: SttProvider | null
}

/** Sube una frase grabada al backend, que la transcribe con Groq o, de respaldo, con Paimon. */
export async function transcribeAudio(audio: Blob): Promise<Transcription> {
  const form = new FormData()
  form.append('audio', audio, 'voz.wav')

  let res: Response
  try {
    res = await fetch(`${API_URL}/voz/transcribir`, { method: 'POST', body: form })
  } catch {
    throw new ApiError('No se pudo conectar con el servidor', 0)
  }
  const data = (await res.json().catch(() => null)) as { text?: string; provider?: string; message?: string } | null
  if (!res.ok) {
    throw new ApiError(data?.message ?? `Error del servicio de voz (${res.status})`, res.status)
  }
  const provider = data?.provider === 'groq' || data?.provider === 'paimon' ? data.provider : null
  return { text: (data?.text ?? '').trim(), provider }
}
