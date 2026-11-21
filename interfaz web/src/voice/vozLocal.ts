/**
 * Voz → texto SIN conexión con Vosk (Kaldi en WASM) y su modelo pequeño en español (~38 MB).
 *
 * Para la palabra «ayuda» NO se busca en el texto libre (ahí se confunde con cualquier cosa):
 * un segundo reconocedor con gramática cerrada solo puede oír «ayuda» o «[unk]» (otra cosa),
 * así que decide entre esas dos opciones y da una confianza por palabra.
 *
 * El modelo viene con el sitio (public/vosk). La primera vez se guarda en la caché del
 * navegador (Cache API) para que funcione después sin red.
 */
import type { Model } from 'vosk-browser'

const MODELO_URL = `${import.meta.env.BASE_URL}vosk/vosk-model-small-es-0.42.tgz`
const CACHE = 'voz-local'
const GRAMATICA = JSON.stringify(['ayuda', 'ayúdame', 'ayúdenme', 'ayúdeme', '[unk]'])
/** Confianza mínima (0–1) para aceptar «ayuda» de la gramática. Súbela si se activa sola. */
const CONFIANZA_AYUDA = 0.6

let cargando: Promise<Model> | null = null

/** Abre el modelo (de la caché, o lo descarga y lo guarda). Se puede llamar varias veces. */
export function cargarVozLocal(): Promise<Model> {
  cargando ??= (async () => {
    const cache = await caches.open(CACHE)
    let resp = await cache.match(MODELO_URL)
    if (!resp) {
      resp = await fetch(MODELO_URL)
      if (!resp.ok) throw new Error(`no se pudo descargar la voz sin conexión (${resp.status})`)
      await cache.put(MODELO_URL, resp.clone())
    }
    const url = URL.createObjectURL(await resp.blob())
    const { createModel } = await import('vosk-browser')
    return createModel(url)
  })().catch(e => {
    cargando = null // permitir reintentar
    throw e
  })
  return cargando
}

/** ¿El modelo ya está guardado en este dispositivo? (sirve sin red) */
export async function vozLocalDescargada(): Promise<boolean> {
  try {
    return typeof caches !== 'undefined' && !!(await (await caches.open(CACHE)).match(MODELO_URL))
  } catch {
    return false
  }
}

/** Audio grabado (wav, webm…) → muestras mono a 16 kHz. */
async function aMono16k(audio: Blob): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: 16000 })
  try {
    const buf = await ctx.decodeAudioData(await audio.arrayBuffer())
    return buf.getChannelData(0)
  } finally {
    void ctx.close()
  }
}

type Palabra = { word: string; conf: number }

export interface ResultadoLocal {
  texto: string
  /** Se oyó «ayuda» (o «ayúdame»…) con confianza suficiente. */
  ayuda: boolean
  /** Además de «ayuda» se dijo algo más (una petición). */
  conPeticion: boolean
}

/** Transcribe una frase en el dispositivo y dice si contiene «ayuda». */
export async function transcribirLocal(audio: Blob): Promise<ResultadoLocal> {
  const model = await cargarVozLocal()
  const muestras = await aMono16k(audio)
  const libre = new model.KaldiRecognizer(16000)
  const kws = new model.KaldiRecognizer(16000, GRAMATICA)
  // El worker atiende los mensajes en orden: cuando llega el resultado de `fin`,
  // ya llegaron todos los de `libre` y `kws`.
  const fin = new model.KaldiRecognizer(16000, '["[unk]"]')
  kws.setWords(true)
  const textos: string[] = []
  const palabras: Palabra[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('la voz sin conexión tardó demasiado')), 20000)
      libre.on('result', m => { if (m.event === 'result' && m.result.text) textos.push(m.result.text) })
      kws.on('result', m => { if (m.event === 'result') palabras.push(...(m.result.result ?? [])) })
      fin.on('result', () => { clearTimeout(t); resolve() })
      for (const r of [libre, kws, fin]) r.on('error', m => { clearTimeout(t); reject(new Error(m.event === 'error' ? m.error : 'error de voz')) })
      libre.acceptWaveformFloat(muestras, 16000)
      kws.acceptWaveformFloat(muestras, 16000)
      libre.retrieveFinalResult()
      kws.retrieveFinalResult()
      fin.retrieveFinalResult()
    })
  } finally {
    libre.remove(); kws.remove(); fin.remove()
  }
  const ayuda = palabras.some(p => p.word.startsWith('ay') && p.conf >= CONFIANZA_AYUDA)
  const otras = palabras.filter(p => p.word === '[unk]').length
  const texto = textos.join(' ').trim()
  console.info('[voz sin red]', { texto, palabras })
  return { texto, ayuda, conPeticion: ayuda && (otras >= 2 || texto.split(' ').length >= 3) }
}
