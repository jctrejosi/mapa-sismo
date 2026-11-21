import { useCallback, useEffect, useRef, useState } from 'react'
import botImg from '../../assets/bot.png'
import { request } from '../api/client'
import { detectWakeWord, isNoise } from '../voice/wakeWord'
import { transcribeAudio } from '../voice/transcribe'
import { canSpeak, speak, stopSpeaking } from '../voice/speak'
import { useVoiceListener, type ListenerState } from '../voice/useVoiceListener'

/** Tras este tiempo sin hablar, vuelve a esperar la palabra "ayuda". */
const CONVERSATION_TIMEOUT_MS = 45_000

const VOICE_STATUS: Record<ListenerState, string> = {
  apagado: '',
  iniciando: 'Activando micrófono…',
  escuchando: 'Escuchando…',
  grabando: 'Te estoy oyendo…',
  error: 'Micrófono no disponible',
}

type ChatMessage = { role: 'user' | 'assistant'; content: string }

/** Acciones rápidas = las calling functions del bot, como botones seleccionables. */
const QUICK_ACTIONS: { label: string; message: string }[] = [
  { label: '📝 Reportar una necesidad', message: 'Quiero reportar una necesidad' },
  { label: '🤝 Buscar ayuda', message: 'Busco ayuda' },
]

function getSessionId(): string {
  return `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

interface Props {
  ciudad: string
}

/**
 * Chatbot "Anay" de Monitor sísmico.
 * - Botón flotante con el ícono del bot sobre el mapa.
 * - En escritorio abre un panel flotante; en móvil el chat ocupa TODA la pantalla.
 * - El backend del bot tiene 2 funciones: realizar_reporte y buscar_ayuda.
 */
export default function ChatbotWidget({ ciudad }: Props) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [showHint, setShowHint] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  const sessionRef = useRef<string>(getSessionId())
  const historyRef = useRef<{ role: string; content: string }[]>([])

  // ── Voz: escucha de "ayuda" (Paimon) + respuestas habladas ──
  const [voiceOn, setVoiceOn] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [conversing, setConversing] = useState(false)
  const conversingRef = useRef(false)
  const conversationTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voiceOnRef = useRef(voiceOn)
  voiceOnRef.current = voiceOn

  // Bienvenida del bot al abrir por primera vez
  useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([{ role: 'assistant', content: '¡Hola! Soy Anay, tu asistente solidaria 😊 ¿Necesitas reportar algo o buscas quién te ayude?' }])
      historyRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, loading, open])

  const send = async (raw: string) => {
    const text = raw.trim()
    if (!text || loading) return
    setInput('')
    setMessages(prev => [...prev, { role: 'user', content: text }])
    historyRef.current.push({ role: 'user', content: text })
    setLoading(true)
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
      setLoading(false)
      await say(data.reply)
    } catch (e) {
      const detail = e instanceof Error ? e.message.trim() : ''
      const content = detail
        ? `El asistente no está disponible: ${detail}.`
        : 'Lo siento, no pude conectar con el asistente. Inténtalo de nuevo en unos segundos.'
      setMessages(prev => [...prev, { role: 'assistant', content }])
      setLoading(false)
      await say(content)
    }
  }

  /** Lee en voz alta (solo con el modo voz activo) y pausa el micrófono mientras habla. */
  async function say(text: string) {
    if (!voiceOnRef.current || !canSpeak()) return
    setSpeaking(true)
    try { await speak(text) } finally { setSpeaking(false) }
    if (conversingRef.current) keepConversation()
  }

  const endConversation = useCallback(() => {
    if (conversationTimer.current) clearTimeout(conversationTimer.current)
    conversationTimer.current = null
    conversingRef.current = false
    setConversing(false)
  }, [])

  /** Mantiene la conversación por voz abierta; sin actividad, vuelve a esperar "ayuda". */
  function keepConversation() {
    conversingRef.current = true
    setConversing(true)
    if (conversationTimer.current) clearTimeout(conversationTimer.current)
    conversationTimer.current = setTimeout(endConversation, CONVERSATION_TIMEOUT_MS)
  }

  /** Cada frase hablada: se transcribe con Paimon y se decide qué hacer con ella. */
  async function handleUtterance(wav: Blob) {
    setTranscribing(true)
    let text = ''
    try {
      text = await transcribeAudio(wav)
    } catch (e) {
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: `No pude entender el audio (${e instanceof Error ? e.message : 'error de voz'}).`,
      }])
      return
    } finally {
      setTranscribing(false)
    }
    if (isNoise(text)) return

    if (conversingRef.current) {
      keepConversation()
      await send(text)
      return
    }
    const wake = detectWakeWord(text)
    if (!wake.detected) return
    setShowHint(false)
    setOpen(true)
    keepConversation()
    if (wake.hasRequest) {
      await send(text)
    } else {
      const prompt = 'Te escucho. Cuéntame qué necesitas.'
      setMessages(prev => [...prev, { role: 'assistant', content: prompt }])
      await say(prompt)
    }
  }

  const { state: listenerState, error: listenerError } = useVoiceListener({
    enabled: voiceOn,
    paused: speaking || transcribing || loading,
    onUtterance: wav => { void handleUtterance(wav) },
  })

  const toggleVoice = () => {
    if (voiceOn) {
      stopSpeaking()
      endConversation()
    }
    setVoiceOn(v => !v)
  }

  // Al cerrar el chat se termina la conversación por voz (vuelve a esperar "ayuda").
  useEffect(() => {
    if (!open) { endConversation(); stopSpeaking() }
  }, [open, endConversation])

  useEffect(() => () => {
    if (conversationTimer.current) clearTimeout(conversationTimer.current)
    stopSpeaking()
  }, [])

  const voiceStatus = transcribing
    ? 'Procesando lo que dijiste…'
    : speaking
      ? 'Anay está hablando…'
      : listenerState === 'escuchando' && !conversing
        ? 'Di «ayuda» para hablar con Anay'
        : VOICE_STATUS[listenerState]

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
          aria-label="Abrir chat con Anay"
        >
          <img src={botImg} alt="Anay" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
        </button>
      )}

      {/* ── Modo voz: escucha la palabra «ayuda» ── */}
      {!open && (
        <button
          type="button"
          onClick={toggleVoice}
          className={`voice-fab${voiceOn ? ' voice-fab-on' : ''}${listenerState === 'grabando' ? ' voice-fab-rec' : ''}`}
          aria-pressed={voiceOn}
          aria-label={voiceOn ? 'Desactivar el modo voz' : 'Activar el modo voz: di «ayuda» para hablar con Anay'}
          title={voiceOn ? 'Desactivar modo voz' : 'Activar modo voz (di «ayuda»)'}
        >
          🎙️
        </button>
      )}
      {voiceOn && !open && (listenerError || voiceStatus) && (
        <div className={`voice-status${listenerError ? ' voice-status-error' : ''}`} role="status" aria-live="polite">
          {listenerError ?? voiceStatus}
        </div>
      )}

      {/* ── Burbuja de atención ── */}
      {showHint && !open && !voiceOn && (
        <div className="bot-hint" onClick={openWidget}>
          ¡Hola! Soy Anay 😊 ¿Necesitas ayuda?
        </div>
      )}

      {/* ── Chat (móvil: pantalla completa; desktop: panel flotante) ── */}
      {open && (
        <div className="bot-overlay" onClick={() => setOpen(false)}>
          <div className="bot-panel" onClick={e => e.stopPropagation()}>
            <div className="bot-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img src={botImg} alt="Anay" style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }} />
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--c-brand-text)' }}>Anay</div>
                  <div style={{ fontSize: 11, color: listenerError ? '#b42318' : 'var(--c-brand-text)' }} role="status" aria-live="polite">
                    {voiceOn ? `🎙️ ${listenerError ?? (voiceStatus || 'Modo voz')}` : '● En línea — Monitor sísmico'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleVoice}
                className={`voice-toggle${voiceOn ? ' voice-toggle-on' : ''}`}
                aria-pressed={voiceOn}
                aria-label={voiceOn ? 'Desactivar el modo voz' : 'Activar el modo voz'}
                title={voiceOn ? 'Desactivar modo voz' : 'Hablar con Anay por voz'}
              >
                🎙️
              </button>
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 22, color: 'var(--c-subtle)', padding: '0 2px', lineHeight: 1 }} aria-label="Cerrar chat">
                ✕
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
                placeholder="Escribe tu mensaje…"
                disabled={loading}
              />
              <button type="submit" className="bot-send" disabled={loading || !input.trim()}>➤</button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
