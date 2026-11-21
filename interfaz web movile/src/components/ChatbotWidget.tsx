import { useEffect, useRef, useState } from 'react'
import botImg from '../../assets/bot-sismico.webp'
import { request } from '../api/client'
import { esSinRed, SIN_RED_BOT } from '../offline'
import { LIBRE, responder as responderSinRed, type EstadoBot } from '../botOffline'
import { contextoBot, guardarReporte, ubicacionGps } from '../botOfflineStore'
import type { Store } from '../store'
import { detenerEscucha, escuchar, mensajeErrorVoz, vozDisponible } from '../vozNativa'
import { cargarVozLocal, transcribirLocal } from '../voice/vozLocal'
import { MicIcon, SendHorizontalIcon, SmileIcon, XIcon } from 'lucide-react'

type ChatMessage = { role: 'user' | 'assistant'; content: string }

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
      const data = await request<{ reply: string; session_id?: string; payload?: unknown }>('/bot/chat', {
        method: 'POST',
        body: {
          message: text,
          session_id: sessionRef.current,
          history: historyRef.current.slice(-12),
          contexto: { ciudad },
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

            <form
              className="bot-input-row"
              onSubmit={e => { e.preventDefault(); send(input) }}
            >
              <input
                className="bot-input"
                value={input}
                onChange={e => setInput(e.target.value)}
                placeholder={escuchando || grabando ? 'Te escucho… toca el micrófono para terminar' : 'Escribe tu mensaje…'}
                disabled={loading || escuchando || grabando}
              />
              {hayVoz && (
                <button
                  type="button"
                  className="bot-send"
                  onClick={tocarMicrofono}
                  disabled={loading}
                  aria-label={escuchando || grabando ? 'Terminar de escuchar' : 'Hablar con Sísmico'}
                  aria-pressed={escuchando || grabando}
                  style={escuchando || grabando ? { background: '#c0392b', color: '#fff' } : undefined}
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
