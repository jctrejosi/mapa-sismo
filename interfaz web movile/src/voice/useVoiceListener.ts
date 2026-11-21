import { useEffect, useRef, useState } from 'react'

/**
 * Escucha el micrófono y entrega cada FRASE hablada como un WAV (16 kHz, mono).
 *
 * Detección de voz por energía (VAD simple): cuando el volumen supera el ruido
 * de fondo empieza a grabar (con ~0,4 s previos para no cortar la primera
 * sílaba) y termina tras ~0,9 s de silencio. Mientras `paused` es true (se
 * procesa una frase) el audio se ignora, para que el asistente no se escuche a
 * sí mismo.
 *
 * Interrupción («barge-in»): si además `interruptible` es true (Sísmico está
 * HABLANDO), se sigue escuchando con un umbral más alto que el eco de su propia
 * voz. Si la persona habla de forma sostenida (~0,35 s) se llama `onBargeIn`
 * (el widget corta la voz de Sísmico) y la frase se graba completa: la persona
 * tiene prioridad sobre Sísmico.
 */

export type ListenerState = 'apagado' | 'iniciando' | 'escuchando' | 'grabando' | 'error'

interface Options {
  enabled: boolean
  paused: boolean
  /** Con `paused`, permite que la persona interrumpa (Sísmico está hablando). */
  interruptible?: boolean
  onBargeIn?: () => void
  onUtterance: (wav: Blob) => void
}

const TARGET_RATE = 16_000
const MIN_THRESHOLD = 0.012
const NOISE_FACTOR = 2.5
const PREROLL_MS = 400
const SILENCE_END_MS = 900
// Bajo a propósito: un «sí» o «no» dicho rápido dura ~200 ms y debe llegar para confirmar registros.
const MIN_SPEECH_MS = 180
const MAX_UTTERANCE_MS = 15_000
// Interrupción: la voz de la persona debe superar claramente el eco de Sísmico y durar lo suficiente
// para no cortarla por un golpe o una tos.
const BARGE_MIN_THRESHOLD = 0.03
const BARGE_ECHO_FACTOR = 3
// 300 ms = 4 bloques de audio (≈ 0,34 s a 48 kHz, ≈ 0,37 s a 44,1 kHz): alcanza para una palabra
// corta como «detente» (≈ 0,5 s) y sigue descartando golpes o toses.
const BARGE_MS = 300
// Al empezar a hablar Sísmico, primero se mide el eco de su voz (sin permitir interrupciones).
const BARGE_CALIBRATION_MS = 700

function rms(buf: Float32Array): number {
  let sum = 0
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
  return Math.sqrt(sum / buf.length)
}

/** Une los fragmentos, baja a 16 kHz y codifica WAV PCM de 16 bits. */
export function encodeWav(chunks: Float32Array[], inputRate: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const ratio = inputRate / TARGET_RATE
  const outLen = Math.floor(total / ratio)
  const merged = new Float32Array(total)
  let offset = 0
  for (const c of chunks) { merged.set(c, offset); offset += c.length }

  const view = new DataView(new ArrayBuffer(44 + outLen * 2))
  const writeStr = (pos: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)) }
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + outLen * 2, true); writeStr(8, 'WAVE')
  writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, TARGET_RATE, true); view.setUint32(28, TARGET_RATE * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  writeStr(36, 'data'); view.setUint32(40, outLen * 2, true)

  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(Math.floor((i + 1) * ratio), total)
    let acc = 0
    for (let j = start; j < end; j++) acc += merged[j]
    const s = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([view], { type: 'audio/wav' })
}

export function useVoiceListener({ enabled, paused, interruptible = false, onBargeIn, onUtterance }: Options) {
  const [state, setState] = useState<ListenerState>('apagado')
  const [error, setError] = useState<string | null>(null)
  const pausedRef = useRef(paused)
  const interruptibleRef = useRef(interruptible)
  const onUtteranceRef = useRef(onUtterance)
  const onBargeInRef = useRef(onBargeIn)
  pausedRef.current = paused
  interruptibleRef.current = interruptible
  onUtteranceRef.current = onUtterance
  onBargeInRef.current = onBargeIn

  useEffect(() => {
    // Al apagar se limpia también el error: si no, al volver a activar y fallar igual de rápido,
    // React agruparía los dos cambios y el aviso no se repetiría.
    if (!enabled) { setState('apagado'); setError(null); return }
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('error')
      setError('Este navegador no permite usar el micrófono aquí (se necesita https o localhost).')
      return
    }

    let cancelled = false
    let cleanup = () => {}
    setState('iniciando')
    setError(null)

    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then(stream => {
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }
        // Si el audio no se puede iniciar, el micrófono NO debe quedar encendido ni decir «sin permiso».
        try {
          cleanup = startProcessing(stream)
        } catch {
          stream.getTracks().forEach(t => t.stop())
          if (!cancelled) { setState('error'); setError('No pude iniciar el audio del micrófono en este teléfono.') }
          return
        }
        setState('escuchando')
      })
      .catch(() => {
        if (cancelled) return
        setState('error')
        setError('No hay permiso para usar el micrófono. Actívalo en el navegador e inténtalo de nuevo.')
      })

    function startProcessing(stream: MediaStream): () => void {
      const ctx = new AudioContext()
      // En el WebView de iPhone el contexto puede nacer «suspendido» (no se creó dentro del
      // toque del usuario): sin reanudarlo la app «escucharía» en silencio.
      void ctx.resume().catch(() => { /* ya estaba activo */ })
      // También si el sistema lo suspende después (una llamada, otra app con audio).
      ctx.onstatechange = () => {
        if (ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => { /* se reintenta */ })
      }
      const source = ctx.createMediaStreamSource(stream)
      const processor = ctx.createScriptProcessor(4096, 1, 1)
      const mute = ctx.createGain()
      mute.gain.value = 0
      const bufferMs = (4096 / ctx.sampleRate) * 1000
      const prerollMax = Math.ceil(PREROLL_MS / bufferMs)

      let noiseFloor = MIN_THRESHOLD / NOISE_FACTOR
      let preroll: Float32Array[] = []
      let speech: Float32Array[] | null = null
      let speechMs = 0
      let silenceMs = 0
      // Nivel del eco de Sísmico mientras habla y tiempo seguido por encima del umbral de interrupción.
      let echoFloor = MIN_THRESHOLD
      let bargeMs = 0
      // Tiempo que lleva hablando Sísmico (para la calibración del eco) y suma de niveles medidos.
      let speakingMs = 0
      let echoSum = 0

      const finish = () => {
        const chunks = speech
        const voicedMs = speechMs
        speech = null
        speechMs = 0
        silenceMs = 0
        setState('escuchando')
        if (chunks && voicedMs >= MIN_SPEECH_MS) onUtteranceRef.current(encodeWav(chunks, ctx.sampleRate))
      }

      /** Sísmico está hablando: solo se detecta si la persona la interrumpe. */
      const listenForBargeIn = (buf: Float32Array, level: number) => {
        preroll = [...preroll, buf].slice(-prerollMax)
        speakingMs += bufferMs
        if (speakingMs <= BARGE_CALIBRATION_MS) {
          // Calibración: nivel medio del eco de Sísmico en los primeros instantes de su respuesta.
          echoSum += level
          echoFloor = Math.max(MIN_THRESHOLD, echoSum / Math.max(1, Math.round(speakingMs / bufferMs)))
          return
        }
        const threshold = Math.max(BARGE_MIN_THRESHOLD, echoFloor * BARGE_ECHO_FACTOR, noiseFloor * NOISE_FACTOR * 1.5)
        if (level <= threshold) {
          echoFloor = echoFloor * 0.9 + level * 0.1
          bargeMs = 0
          return
        }
        bargeMs += bufferMs
        if (bargeMs < BARGE_MS) return
        bargeMs = 0
        speech = [...preroll]
        speechMs = BARGE_MS
        silenceMs = 0
        setState('grabando')
        onBargeInRef.current?.()
      }

      processor.onaudioprocess = e => {
        const bargeInMode = pausedRef.current && interruptibleRef.current
        if (!bargeInMode) { speakingMs = 0; echoSum = 0 }
        if (pausedRef.current && !bargeInMode) {
          if (speech) { speech = null; setState('escuchando') }
          preroll = []
          bargeMs = 0
          return
        }
        const buf = new Float32Array(e.inputBuffer.getChannelData(0))
        const level = rms(buf)
        const threshold = Math.max(MIN_THRESHOLD, noiseFloor * NOISE_FACTOR)
        const loud = level > threshold

        if (!speech && bargeInMode) { listenForBargeIn(buf, level); return }
        if (!speech) {
          noiseFloor = noiseFloor * 0.95 + level * 0.05
          preroll = [...preroll, buf].slice(-prerollMax)
          if (loud) { speech = [...preroll]; speechMs = bufferMs; silenceMs = 0; setState('grabando') }
          return
        }
        speech.push(buf)
        if (loud) { speechMs += bufferMs; silenceMs = 0 } else { silenceMs += bufferMs }
        const totalMs = speech.length * bufferMs
        if (silenceMs >= SILENCE_END_MS || totalMs >= MAX_UTTERANCE_MS) finish()
      }

      source.connect(processor)
      processor.connect(mute)
      mute.connect(ctx.destination)

      return () => {
        processor.onaudioprocess = null
        source.disconnect()
        processor.disconnect()
        mute.disconnect()
        stream.getTracks().forEach(t => t.stop())
        void ctx.close()
      }
    }

    return () => { cancelled = true; cleanup() }
  }, [enabled])

  return { state, error }
}
