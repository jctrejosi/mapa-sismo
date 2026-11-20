import { API_URL, ApiError } from '../api/client'

/** Sube una frase grabada al backend, que la transcribe con Paimon. */
export async function transcribeAudio(audio: Blob): Promise<string> {
  const form = new FormData()
  form.append('audio', audio, 'voz.wav')

  let res: Response
  try {
    res = await fetch(`${API_URL}/voz/transcribir`, { method: 'POST', body: form })
  } catch {
    throw new ApiError('No se pudo conectar con el servidor', 0)
  }
  const data = (await res.json().catch(() => null)) as { text?: string; message?: string } | null
  if (!res.ok) {
    throw new ApiError(data?.message ?? `Error del servicio de voz (${res.status})`, res.status)
  }
  return (data?.text ?? '').trim()
}
