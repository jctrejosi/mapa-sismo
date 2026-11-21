import { useEffect, useRef, useState } from 'react'
import botImg from '../../assets/bot-sismico.webp'
import { request } from '../api/client'
import { esSinRed, SIN_RED_BOT } from '../offline'
import { LIBRE, responder as responderSinRed, type EstadoBot } from '../botOffline'
import { contextoBot, guardarReporte, ubicacionGps, ubicacionParaBot } from '../botOfflineStore'
import type { Store } from '../store'
import { detenerEscucha, escuchar, mensajeErrorVoz, vozDisponible } from '../vozNativa'
import { cargarVozLocal, transcribirLocal } from '../voice/vozLocal'
import { useVoiceListener } from '../voice/useVoiceListener'
import { transcribeAudio } from '../voice/transcribe'
import { probarMicrofono } from '../voice/microfono'
import { speak, stopSpeaking } from '../voice/speak'
import { detectLocalCommand, isEchoOf, isNoise } from '../voice/wakeWord'
import { MicIcon, SendHorizontalIcon, SmileIcon, XIcon } from 'lucide-react'

type ChatMessage = { role: 'user' | 'assistant'; content: string }

const MIC_APAGADO = 'Listo, me detuve y apagué el micrófono. Toca el micrófono cuando quieras volver a hablar conmigo.'
const SIN_PERMISO_MIC = 'Necesito permiso de micrófono para escucharte. Actívalo en los ajustes de la app, o escribe tu mensaje.'

/** Acciones rápidas = las calling functions del bot, como botones seleccionables. */
const QUICK_ACTIONS: { label: string; message: string }[] = [
  { label: 'Reportar una necesidad', message: 'Quiero reportar una necesidad' },
  { label: 'Buscar ayuda', message: 'Busco ayuda' },
]

function getSessionId(): string {
  return `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

interface Props {
  ciudad: string
  /** Datos y cola del store: sin conexión, Sísmico responde con reglas y guarda reportes en la cola. */
  store?: Store
}

/**
 * Chatbot "Sísmico" de Monitor sísmico.
 * - Botón flotante con el ícono del bot sobre el mapa.
 * - En escritorio abre un panel flotante; en móvil el chat ocupa TODA la pantalla.
 * - El backend del bot tiene 2 funciones: realizar_reporte y buscar_ayuda.
 */
export default function ChatbotWidget({ ciudad, store }: Props) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [showHint, setShowHint] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  const sessionRef = useRef<string>(getSessionId())
  const historyRef = useRef<{ role: string; content: string }[]>([])

  // Bienvenida del bot al abrir por primera vez
  useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([{ role: 'assistant', content: '¡Hola! Soy Sísmico, tu asistente solidario ¿Necesitas reportar algo o buscas quién te ayude?' }])
      historyRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, loading, open])

  // ── Sísmico sin conexión (reglas locales + cola) ──
  const sinRedRef = useRef<EstadoBot>(LIBRE)
  const gpsRef = useRef<Promise<{ lat: number; lng: number } | null> | null>(null)
  const avisoSinRedRef = useRef(false)

  async function responderOffline(text: string) {
    let content = SIN_RED_BOT
    if (store) {
      gpsRef.current ??= ubicacionGps()
      const gps = await Promise.race([gpsRef.current, new Promise<null>(r => setTimeout(() => r(null), 300))])
      const r = responderSinRed(text, sinRedRef.current, contextoBot(store, gps))
      sinRedRef.current = r.estado
      content = r.guardar ? await guardarReporte(store, ciudad, r.guardar, await gpsRef.current) : r.reply
      if (!avisoSinRedRef.current) { avisoSinRedRef.current = true; content = `Sin conexión: te atiendo en modo básico.\n${content}` }
    }
    setMessages(prev => [...prev, { role: 'assistant', content }])
    historyRef.current.push({ role: 'assistant', content })
  }

  const send = async (raw: string) => {
    const text = raw.trim()
    if (!text || loading) return
    setInput('')
    setMessages(prev => [...prev, { role: 'user', content: text }])
    historyRef.current.push({ role: 'user', content: text })
    setLoading(true)
    // Un reporte empezado sin red se termina en modo básico aunque vuelva la señal.
    if (sinRedRef.current.paso !== 'libre' || navigator.onLine === false) {
      try { await responderOffline(text) } finally { setLoading(false) }
      return
    }
    try {
      const gps = await ubicacionParaBot(text)
      const data = await request<{ reply: string; session_id?: string; payload?: unknown }>('/bot/chat', {
        method: 'POST',
        body: {
          message: text,
          session_id: sessionRef.current,
          history: historyRef.current.slice(-12),
          contexto: { ciudad, modo_voz: modoVozRef.current, ...(gps ?? {}) },
        },
      })
      if (data.session_id) sessionRef.current = data.session_id
      setMessages(prev => [...prev, { role: 'assistant', content: data.reply }])
      historyRef.current.push({ role: 'assistant', content: data.reply })
    } catch (e) {
      if (esSinRed(e)) return await responderOffline(text)
      const detail = e instanceof Error ? e.message.trim() : ''
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: detail
          ? `El asistente no está disponible: ${detail}.`
          : 'Lo siento, no pude conectar con el asistente. Inténtalo de nuevo en unos segundos.',
      }])
    } finally {
      setLoading(false)
    }
  }

  // ── Voz a texto ──
  // 1) Reconocedor del teléfono (Google/Apple): rápido; sin datos solo si el español está descargado.
  // 2) Respaldo sin red: se graba la frase y Vosk la transcribe en el propio teléfono
  //    (el modelo, ~38 MB, va dentro de la APK; ver voice/vozLocal.ts).
  const [hayVozNativa, setHayVozNativa] = useState(false)
  const [escuchando, setEscuchando] = useState(false)
  const [grabando, setGrabando] = useState(false)
  const grabadorRef = useRef<MediaRecorder | null>(null)
  const puedeGrabar = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  const hayVoz = hayVozNativa || puedeGrabar
  useEffect(() => { vozDisponible().then(setHayVozNativa) }, [])

  const avisar = (content: string) => setMessages(prev => [...prev, { role: 'assistant', content }])

  /** Graba hasta que se toque otra vez el micrófono (o 15 s) y transcribe en el dispositivo. */
  async function grabarYTranscribirLocal() {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      avisar('Necesito permiso de micrófono para escucharte. Actívalo en los ajustes de la app, o escribe tu mensaje.')
      return
    }
    const partes: Blob[] = []
    const grabador = new MediaRecorder(stream)
    grabadorRef.current = grabador
    grabador.ondataavailable = e => { if (e.data.size) partes.push(e.data) }
    const limite = window.setTimeout(() => grabador.state === 'recording' && grabador.stop(), 15000)
    grabador.onstop = async () => {
      window.clearTimeout(limite)
      stream.getTracks().forEach(tr => tr.stop())
      grabadorRef.current = null
      setGrabando(false)
      setLoading(true)
      try {
        const { texto } = await transcribirLocal(new Blob(partes, { type: grabador.mimeType }))
        setLoading(false)
        if (texto) await send(texto)
        else avisar('No te entendí. Toca el micrófono e intenta de nuevo, o escríbelo.')
      } catch {
        setLoading(false)
        avisar('No pude entender el audio. Escribe tu mensaje.')
      }
    }
    grabador.start()
    setGrabando(true)
  }

  async function tocarMicrofono() {
    if (grabando) { grabadorRef.current?.stop(); return }
    if (escuchando) { detenerEscucha(); return }
    // Se va abriendo la voz sin conexión (tarda unos segundos), por si el reconocedor del teléfono falla.
    cargarVozLocal().catch(() => { /* se reintenta luego */ })
    if (!hayVozNativa) { await grabarYTranscribirLocal(); return }
    setEscuchando(true)
    try {
      const texto = await escuchar()
      if (texto) await send(texto)
    } catch (e) {
      const sinRed = /network|server/i.test(e instanceof Error ? e.message : String(e))
      if (sinRed && puedeGrabar) {
        setEscuchando(false)
        await grabarYTranscribirLocal()
        return
      }
      avisar(mensajeErrorVoz(e))
    } finally {
      setEscuchando(false)
    }
  }

  const openWidget = () => {
    setShowHint(false)
    setOpen(true)
  }

  // ── Modo voz (interruptor) ──
  // Un toque en el micrófono lo activa: escucha cada frase, la transcribe (el servidor, o Vosk sin
  // red), la manda a Sísmico, lee la respuesta en voz alta y vuelve a escuchar. Otro toque lo apaga.
  // Mientras Sísmico habla o procesa, el micrófono está en pausa (no se escucha a sí mismo); solo se
  // le puede interrumpir hablando claramente encima.
  const puedeModoVoz = puedeGrabar && typeof AudioContext !== 'undefined'
  const [modoVoz, setModoVoz] = useState(false)
  const [hablando, setHablando] = useState(false)
  const [transcribiendo, setTranscribiendo] = useState(false)
  const modoVozRef = useRef(false)
  const leidosRef = useRef(0) // mensajes que ya se leyeron o se saltaron al activar el modo
  const ultimaRespuestaRef = useRef('')
  const interrumpioRef = useRef(false)

  const decirIdRef = useRef(0)
  const decir = async (texto: string) => {
    if (!modoVozRef.current) return
    ultimaRespuestaRef.current = texto
    const id = ++decirIdRef.current // solo la última locución puede soltar el micrófono
    setHablando(true)
    // Tope por si el motor de voz del teléfono nunca avisa que terminó: sin él, el micrófono
    // quedaría en pausa para siempre.
    const tope = new Promise<void>(r => setTimeout(r, 4000 + texto.length * 90))
    try { await Promise.race([speak(texto), tope]) } catch { /* sin voz: el texto queda escrito */ }
    // Un instante de silencio antes de volver a escuchar, para no captar la cola y el eco de la voz.
    await new Promise<void>(r => setTimeout(r, 500))
    if (id === decirIdRef.current) setHablando(false)
  }

  const apagarVoz = () => {
    modoVozRef.current = false // decir() ya no habla aunque llegue una respuesta antes del próximo render
    stopSpeaking()
    setHablando(false)
    setModoVoz(false)
  }

  const activandoRef = useRef(false)
  const alternarVoz = async () => {
    if (modoVoz) { apagarVoz(); return }
    if (activandoRef.current) return // un doble toque mientras sale el diálogo de permiso
    activandoRef.current = true
    // Antes de entrar al modo voz se comprueba el micrófono: eso dispara el permiso del sistema
    // y, si algo falla, el chat explica la causa exacta en lugar de quedarse mudo.
    const sondeo = await probarMicrofono().finally(() => { activandoRef.current = false })
    if (!sondeo.ok) { setShowHint(false); setOpen(true); avisar(sondeo.mensaje); return }
    leidosRef.current = messages.length // no se relee lo anterior; la bienvenida sí se lee
    modoVozRef.current = true
    setShowHint(false)
    setOpen(true)
    setModoVoz(true)
    // Sin red la primera frase tardaría en abrir Vosk: se deja listo desde ahora.
    if (navigator.onLine === false) cargarVozLocal().catch(() => { /* se reintenta al transcribir */ })
  }

  /** Cada frase hablada: se transcribe y se decide qué hacer con ella. */
  const alHablar = async (wav: Blob) => {
    const interrumpio = interrumpioRef.current
    interrumpioRef.current = false
    setTranscribiendo(true)
    let texto = ''
    try {
      texto = (await transcribeAudio(wav)).text
    } catch (e) {
      avisar(`No pude entender el audio (${e instanceof Error ? e.message : 'error de voz'}). Inténtalo de nuevo o escribe tu mensaje.`)
      return
    } finally {
      setTranscribiendo(false)
    }
    if (!modoVozRef.current || isNoise(texto)) return
    const orden = detectLocalCommand(texto)
    // «Detente» va primero: funciona siempre y antes del filtro de eco.
    if (orden === 'detener' || orden === 'apagar_voz') { apagarVoz(); avisar(MIC_APAGADO); return }
    // Interrupción falsa: el micrófono captó la propia voz de Sísmico por el altavoz.
    if (interrumpio && isEchoOf(texto, ultimaRespuestaRef.current)) return
    if (orden === 'callar') { stopSpeaking(); setHablando(false); return }
    if (orden === 'cerrar') { apagarVoz(); setOpen(false); return }
    if (orden === 'abrir_chat') return // el chat ya está abierto
    if (orden === 'repetir') { await decir(ultimaRespuestaRef.current || 'Aún no he dicho nada. ¿En qué te ayudo?'); return }
    await send(texto)
  }

  const { state: estadoEscucha, error: errorEscucha } = useVoiceListener({
    enabled: modoVoz,
    paused: hablando || transcribiendo || loading,
    // Mientras Sísmico habla (y no se procesa nada) la persona puede interrumpirlo hablando.
    interruptible: hablando && !transcribiendo && !loading,
    onBargeIn: () => { interrumpioRef.current = true; stopSpeaking(); setHablando(false) },
    onUtterance: wav => {
      alHablar(wav).catch(() => avisar('Ocurrió un error con la voz. Inténtalo de nuevo o escribe tu mensaje.'))
    },
  })

  // Sísmico lee en voz alta cada respuesta nueva mientras el modo voz está activo.
  useEffect(() => {
    if (!modoVoz || messages.length <= leidosRef.current) return
    const nuevos = messages.slice(leidosRef.current)
    leidosRef.current = messages.length
    const ultima = [...nuevos].reverse().find(m => m.role === 'assistant')
    if (ultima) void decir(ultima.content)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, modoVoz])

  // Sin permiso de micrófono (u otro fallo del audio): se apaga y se explica.
  useEffect(() => {
    if (!modoVoz || !errorEscucha) return
    apagarVoz()
    avisar(SIN_PERMISO_MIC)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorEscucha])

  // Al cerrar el chat se apaga el micrófono; nunca queda escuchando en segundo plano.
  useEffect(() => {
    if (open) return
    if (modoVoz) apagarVoz()
    grabadorRef.current?.stop() // flujo antiguo de una sola frase, si estaba en marcha
    detenerEscucha()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Con la pantalla bloqueada o en otra app el micrófono no debe seguir encendido.
  useEffect(() => {
    const alCambiar = () => { if (document.hidden && modoVozRef.current) apagarVoz() }
    document.addEventListener('visibilitychange', alCambiar)
    return () => document.removeEventListener('visibilitychange', alCambiar)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => stopSpeaking(), [])

  const estadoVoz = transcribiendo
    ? 'Procesando lo que dijiste…'
    : hablando
      ? 'Sísmico está hablando… di «detente» para apagar el micrófono'
      : loading
        ? 'Sísmico está pensando…'
        : estadoEscucha === 'grabando'
          ? 'Te escucho…'
          : estadoEscucha === 'iniciando'
            ? 'Activando el micrófono…'
            : 'Habla cuando quieras. Toca el micrófono para apagarlo.'

  return (
    <>
      {/* ── Botón flotante del bot ── */}
      {!open && (
        <button
          onClick={openWidget}
          className="bot-fab"
          aria-label="Abrir chat con Sísmico"
        >
          <img src={botImg} alt="Sísmico" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
        </button>
      )}

      {/* ── Micrófono junto al bot: abre el chat y escucha de inmediato ── */}
      {!open && hayVoz && (
        <button
          className={`voice-fab${modoVoz || escuchando || grabando ? ' voice-fab-rec' : ''}`}
          onClick={puedeModoVoz ? alternarVoz : () => { openWidget(); void tocarMicrofono() }}
          aria-label="Hablar con Sísmico"
          title="Hablar con Sísmico"
        >
          <MicIcon className="ico" size="1em" aria-hidden />
        </button>
      )}

      {/* ── Burbuja de atención ── */}
      {showHint && !open && (
        <div className="bot-hint" onClick={openWidget}>
          ¡Hola! Soy Sísmico <SmileIcon className="ico" size="1em" aria-hidden /> ¿Necesitas ayuda?
        </div>
      )}

      {/* ── Chat (móvil: pantalla completa; desktop: panel flotante) ── */}
      {open && (
        <div className="bot-overlay" onClick={() => setOpen(false)}>
          <div className="bot-panel" onClick={e => e.stopPropagation()}>
            <div className="bot-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img src={botImg} alt="Sísmico" style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }} />
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--c-brand-text)' }}>Sísmico</div>
                  <div style={{ fontSize: 11, color: 'var(--c-brand-text)' }}>● En línea — Monitor sísmico</div>
                </div>
              </div>
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 22, color: 'var(--c-subtle)', padding: '0 2px', lineHeight: 1 }} aria-label="Cerrar chat">
                <XIcon className="ico" size="1em" aria-hidden />
              </button>
            </div>

            <div className="bot-messages" ref={listRef}>
              {messages.map((m, i) => (
                <div key={i} className={`bot-msg ${m.role === 'user' ? 'bot-msg-user' : 'bot-msg-assistant'}`}>
                  {m.content}
                </div>
              ))}
              {loading && <div className="bot-msg bot-msg-assistant">Escribiendo…</div>}
            </div>

            {/* Acciones rápidas: las calling functions del bot como botones seleccionables */}
            <div className="bot-actions">
              {QUICK_ACTIONS.map(a => (
                <button
                  key={a.message}
                  type="button"
                  className="bot-action"
                  disabled={loading}
                  onClick={() => send(a.message)}
                >
                  {a.label}
                </button>
              ))}
            </div>

            {modoVoz && (
              <div role="status" aria-live="polite" style={{ padding: '4px 16px', fontSize: 12, fontWeight: 700, color: 'var(--c-brand-text)' }}>
                {estadoVoz}
              </div>
            )}

            <form
              className="bot-input-row"
              onSubmit={e => { e.preventDefault(); send(input) }}
            >
              <input
                className="bot-input"
                value={input}
                onChange={e => setInput(e.target.value)}
                placeholder={
                  modoVoz ? 'Habla, o escribe aquí tu mensaje…'
                    : escuchando || grabando ? 'Te escucho… toca el micrófono para terminar'
                      : 'Escribe tu mensaje…'
                }
                disabled={loading || escuchando || grabando}
              />
              {hayVoz && (
                <button
                  type="button"
                  className={`bot-send${modoVoz ? ' voice-fab-rec' : ''}`}
                  onClick={puedeModoVoz ? alternarVoz : tocarMicrofono}
                  disabled={loading && !modoVoz}
                  aria-label={modoVoz ? 'Apagar el micrófono' : escuchando || grabando ? 'Terminar de escuchar' : 'Hablar con Sísmico'}
                  aria-pressed={modoVoz || escuchando || grabando}
                  style={modoVoz || escuchando || grabando ? { background: '#c0392b', color: '#fff' } : undefined}
                >
                  <MicIcon className="ico" size="1em" aria-hidden />
                </button>
              )}
              <button type="submit" className="bot-send" disabled={loading || !input.trim()}><SendHorizontalIcon className="ico" size="1em" aria-hidden /></button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
