import { useCallback, useEffect, useRef, useState } from 'react'
import botImg from '../../assets/bot-sismico.webp'
import { getVisitorId, request } from '../api/client'
import { esSinRed, SIN_RED_BOT } from '../offline'
import { LIBRE, responder as responderSinRed, type EstadoBot } from '../botOffline'
import { contextoBot, guardarReporte, ubicacionGps, ubicacionParaBot } from '../botOfflineStore'
import type { Store } from '../store'
import { detectLocalCommand, detectWakeWord, isEchoOf, isNoise, type LocalCommand } from '../voice/wakeWord'
import { transcribeAudio, type Transcription } from '../voice/transcribe'
import { cargarVozLocal } from '../voice/vozLocal'
import { isSaverOn } from '../saver'
import { canSpeak, speak, stopSpeaking } from '../voice/speak'
import { useVoiceListener, type ListenerState } from '../voice/useVoiceListener'
import { CircleCheckBigIcon, MicIcon, PencilIcon, SendHorizontalIcon, SmileIcon, SquareIcon, XIcon } from 'lucide-react'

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

/** Acción de interfaz que Sísmico pide ejecutar (abrir sección o cambiar de ciudad). */
// `auto`: Sísmico abrió la sección por su cuenta tras una consulta (no la pidió la persona).
type BotAccion = { tipo: 'navegar'; pagina: string; auto?: boolean } | { tipo: 'ciudad'; ciudad: string }
/** Registro listo pero NO guardado: se espera «sí» (guardar) o «no» (corregir). */
type BotConfirmacion = { tipo: string; resumen: string[] }
type BotResponse = {
  reply: string
  session_id?: string
  payload?: { accion?: BotAccion; confirmacion?: BotConfirmacion }
}

/** Acciones rápidas: lo más usado de la plataforma, como botones (también se puede decir por voz). */
const QUICK_ACTIONS: { label: string; message: string }[] = [
  { label: 'Reportar necesidad', message: 'Quiero reportar una necesidad' },
  { label: 'Buscar ayuda', message: 'Busco ayuda' },
  { label: 'Ofrecer ayuda', message: 'Quiero ofrecer ayuda' },
  { label: 'Mascota perdida', message: 'Quiero reportar una mascota perdida' },
  { label: 'Daños en mi casa', message: 'Quiero reportar daños en mi vivienda' },
  { label: 'Puntos de apoyo', message: '¿Qué puntos de apoyo hay cerca?' },
]

const WELCOME =
  '¡Hola! Soy Sísmico, tu asistente solidario Puedo reportar necesidades, buscar quién te ayude, ' +
  'registrar mascotas, daños, viviendas o puntos de apoyo, mostrarte eventos y llevarte a cualquier sección. ¿Qué necesitas?'

/** Aviso (solo en pantalla, Sísmico no lo lee) tras decir «detente» o «apaga el micrófono». */
const MIC_APAGADO = 'Listo, me detuve y apagué el micrófono. Toca el micrófono cuando quieras volver a hablar conmigo.'

/** En pantallas pequeñas el chat tapa la página: al navegar se minimiza (la conversación por voz sigue). */
const isSmallScreen = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches

function getSessionId(): string {
  return `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

interface Props {
  ciudad: string
  /** Abre una sección de la plataforma (id de página: 'mapa', 'eventos', 'mascotas'…). */
  onNavigate?: (pagina: string) => void
  /** Cambia la ciudad seleccionada (etiqueta: 'Manizales', 'Quibdó', 'Colombia'…). */
  onCiudad?: (ciudad: string) => void
  /** Datos y cola del store: sin conexión, Sísmico responde con reglas y guarda reportes en la cola. */
  store?: Store
  /**
   * Muestra los botones flotantes (chat y voz). Se apagan fuera del mapa para que no
   * queden superpuestos sobre las demás secciones; el panel abierto sigue funcionando.
   */
  showTriggers?: boolean
}

/**
 * Chatbot "Sísmico" de Monitor sísmico.
 * - Botones flotantes (chat y voz) solo en el mapa; con el panel abierto sigue respondiendo
 *   aunque Sísmico navegue a otra sección.
 * - En escritorio abre un panel; en móvil el chat ocupa la pantalla.
 * - Por chat o por voz (di «ayuda»), Sísmico registra, consulta y navega por toda la plataforma
 *   (ver bot/app/tools). Las acciones de interfaz llegan en `payload.accion`.
 */
export default function ChatbotWidget({ ciudad, onNavigate, onCiudad, store, showTriggers = true }: Props) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [showHint, setShowHint] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  const sessionRef = useRef<string>(getSessionId())
  const historyRef = useRef<{ role: string; content: string }[]>([])

  // ── Voz: escucha de "ayuda" (transcribe Groq o, de respaldo, Paimon) + respuestas habladas ──
  const [voiceOn, setVoiceOn] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [conversing, setConversing] = useState(false)
  // Lo último que se oyó sin la palabra «ayuda» (para que se vea que el micrófono sí capta).
  const [lastHeard, setLastHeard] = useState('')
  // Sísmico mostró el resumen de un registro y espera «sí» o «no».
  const [awaitingConfirm, setAwaitingConfirm] = useState(false)
  const conversingRef = useRef(false)
  const conversationTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voiceOnRef = useRef(voiceOn)
  voiceOnRef.current = voiceOn
  const lastReplyRef = useRef('')
  // true cuando el chat se minimizó para mostrar una sección: no corta la conversación por voz.
  const minimizedRef = useRef(false)
  // La frase en curso empezó interrumpiendo a Sísmico (para descartar el eco de su propia voz).
  const bargedInRef = useRef(false)

  // Bienvenida del bot al abrir por primera vez
  useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([{ role: 'assistant', content: WELCOME }])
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
      setAwaitingConfirm(r.estado.paso === 'confirmar')
    }
    setMessages(prev => [...prev, { role: 'assistant', content }])
    historyRef.current.push({ role: 'assistant', content })
    lastReplyRef.current = content
    setLoading(false)
    await say(content)
  }

  const send = async (raw: string) => {
    const text = raw.trim()
    if (!text || loading) return
    setInput('')
    setAwaitingConfirm(false)
    setMessages(prev => [...prev, { role: 'user', content: text }])
    // El historial va SIN el mensaje actual (el bot lo recibe aparte en `message`).
    const history = historyRef.current.slice(-12)
    historyRef.current.push({ role: 'user', content: text })
    setLoading(true)
    // Un reporte empezado sin red se termina en modo básico aunque vuelva la señal.
    if (sinRedRef.current.paso !== 'libre' || navigator.onLine === false) return responderOffline(text)
    try {
      const gps = await ubicacionParaBot(text)
      const data = await request<BotResponse>('/bot/chat', {
        method: 'POST',
        body: {
          message: text,
          session_id: sessionRef.current,
          history,
          contexto: { ciudad, visitor_id: getVisitorId() || undefined, modo_voz: voiceOnRef.current, ...(gps ?? {}) },
        },
      })
      if (data.session_id) sessionRef.current = data.session_id
      setMessages(prev => [...prev, { role: 'assistant', content: data.reply }])
      historyRef.current.push({ role: 'assistant', content: data.reply })
      lastReplyRef.current = data.reply
      setLoading(false)
      setAwaitingConfirm(Boolean(data.payload?.confirmacion))
      runAccion(data.payload?.accion)
      await say(data.reply)
    } catch (e) {
      if (esSinRed(e)) return responderOffline(text)
      const detail = e instanceof Error ? e.message.trim() : ''
      const content = detail
        ? `El asistente no está disponible: ${detail}.`
        : 'Lo siento, no pude conectar con el asistente. Inténtalo de nuevo en unos segundos.'
      setMessages(prev => [...prev, { role: 'assistant', content }])
      setLoading(false)
      await say(content)
    }
  }

  /** Ejecuta la acción de interfaz pedida por Sísmico (abrir sección / cambiar ciudad). */
  function runAccion(accion?: BotAccion) {
    if (!accion) return
    if (accion.tipo === 'ciudad' && accion.ciudad) onCiudad?.(accion.ciudad)
    if (accion.tipo === 'navegar' && accion.pagina) {
      onNavigate?.(accion.pagina)
      // Si la abrió Sísmico sola y se chatea por texto, el chat sigue visible para leer la respuesta.
      const leerEnPantalla = accion.auto && !voiceOnRef.current
      if (isSmallScreen() && !leerEnPantalla) { minimizedRef.current = true; setOpen(false) }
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

  /** Cierra el chat por completo y vuelve a esperar «ayuda». */
  function closeChat() {
    minimizedRef.current = false
    setOpen(false)
  }

  /**
   * Apaga el modo voz: Sísmico deja de hablar, termina la conversación y se libera el micrófono
   * (con `enabled` en false, useVoiceListener detiene el audio). Se puede llamar varias veces.
   */
  function turnOffVoice() {
    voiceOnRef.current = false // say() ya no habla aunque llegue una respuesta antes del próximo render
    stopSpeaking()
    setSpeaking(false)
    endConversation()
    setVoiceOn(false)
  }

  /** «Detente» o «apaga el micrófono»: se apaga todo y queda el aviso en el chat (si hay conversación). */
  function stopByVoice() {
    turnOffVoice()
    setMessages(prev => (prev.length ? [...prev, { role: 'assistant', content: MIC_APAGADO }] : prev))
  }

  /**
   * Comandos de voz que se resuelven al instante en el navegador (sin pasar por Sísmico):
   * "cerrar", "repite", "abre el chat", "para". Devuelve true si se atendió.
   * («Detente» y «apaga el micrófono» se atienden antes, en handleUtterance.)
   */
  async function handleLocalCommand(command: LocalCommand | null): Promise<boolean> {
    if (!command) return false
    if (command === 'cerrar') { closeChat(); return true }
    if (command === 'abrir_chat') { minimizedRef.current = false; setOpen(true); keepConversation(); return true }
    // «para», «silencio», «espera»: la voz de Sísmico ya se cortó; queda escuchando.
    if (command === 'callar') { stopSpeaking(); keepConversation(); return true }
    keepConversation()
    await say(lastReplyRef.current || 'Aún no he dicho nada. ¿En qué te ayudo?')
    return true
  }

  /** Cada frase hablada: se transcribe (Groq o Paimon) y se decide qué hacer con ella. */
  async function handleUtterance(wav: Blob) {
    // ¿Esta frase empezó interrumpiendo a Sísmico? Se lee y se reinicia ya (aunque falle la transcripción).
    const barged = bargedInRef.current
    bargedInRef.current = false
    setTranscribing(true)
    let text = ''
    let wakeLocal: Transcription['wake']
    try {
      const t = await transcribeAudio(wav)
      text = t.text
      wakeLocal = t.wake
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
    // «Detente» va primero: funciona siempre (con o sin conversación abierta) y antes del filtro
    // de eco, que podría descartar una frase mezclada con lo que Sísmico estaba diciendo.
    const command = detectLocalCommand(text)
    if (command === 'detener' || command === 'apagar_voz') { stopByVoice(); return }
    // Interrupción falsa: el micrófono captó la propia voz de Sísmico por los altavoces.
    if (barged && isEchoOf(text, lastReplyRef.current)) { setLastHeard(''); return }

    if (conversingRef.current) {
      if (await handleLocalCommand(command)) return
      keepConversation()
      await send(text)
      return
    }
    // Sin red, «ayuda» lo decide el detector de palabra clave del dispositivo (no el texto libre).
    const wake = wakeLocal ?? detectWakeWord(text)
    if (!wake.detected) { setLastHeard(text.slice(0, 60)); return }
    setLastHeard('')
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

  /** La persona empezó a hablar mientras Sísmico hablaba: se corta la voz de Sísmico (la persona tiene prioridad). */
  function interruptSpeech() {
    stopSpeaking()
    setSpeaking(false)
  }

  /** La persona habló encima de Sísmico: se corta su voz y se graba lo que dice. */
  function handleBargeIn() {
    bargedInRef.current = true
    interruptSpeech()
  }

  const { state: listenerState, error: listenerError } = useVoiceListener({
    enabled: voiceOn,
    paused: speaking || transcribing || loading,
    // Mientras Sísmico habla (y no se está procesando nada) la persona puede interrumpirlo hablando.
    interruptible: speaking && !transcribing && !loading,
    onBargeIn: handleBargeIn,
    onUtterance: wav => { void handleUtterance(wav) },
  })

  const toggleVoice = () => {
    if (voiceOn) { turnOffVoice(); return }
    setVoiceOn(true)
    // Con internet (y sin modo ahorro) se deja lista la voz sin conexión: descarga Vosk
    // una vez (~38 MB) en segundo plano. Si falla, se reintenta la próxima vez.
    if (navigator.onLine && !isSaverOn()) cargarVozLocal().catch(() => { /* sin red o sin espacio */ })
  }

  // Al cerrar el chat se termina la conversación por voz (vuelve a esperar "ayuda"),
  // salvo que se haya minimizado para mostrar una sección pedida por voz.
  useEffect(() => {
    if (open) { minimizedRef.current = false; return }
    if (!minimizedRef.current) { endConversation(); stopSpeaking() }
  }, [open, endConversation])

  useEffect(() => () => {
    if (conversationTimer.current) clearTimeout(conversationTimer.current)
    stopSpeaking()
  }, [])

  const voiceStatus = transcribing
    ? 'Procesando lo que dijiste…'
    : speaking
      ? 'Sísmico está hablando… (di «detente» para detenerlo)'
      : listenerState === 'escuchando' && conversing && awaitingConfirm
        ? 'Di «sí» para guardar o «no» para corregir'
        : listenerState === 'escuchando' && !conversing
          ? (lastHeard ? `Oí «${lastHeard}». Di «ayuda» para hablar con Sísmico` : 'Di «ayuda» para hablar con Sísmico')
          : VOICE_STATUS[listenerState]

  const openWidget = () => {
    setShowHint(false)
    setOpen(true)
  }

  return (
    <>
      {/* ── Botón flotante del bot (solo en el mapa) ── */}
      {showTriggers && !open && (
        <button
          onClick={openWidget}
          className="bot-fab"
          aria-label="Abrir chat con Sísmico"
        >
          <img src={botImg} alt="Sísmico" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
        </button>
      )}

      {/* ── Modo voz: escucha la palabra «ayuda» (solo en el mapa) ── */}
      {showTriggers && !open && (
        <button
          type="button"
          onClick={toggleVoice}
          className={`voice-fab${voiceOn ? ' voice-fab-on' : ''}${listenerState === 'grabando' ? ' voice-fab-rec' : ''}`}
          aria-pressed={voiceOn}
          aria-label={voiceOn ? 'Desactivar el modo voz' : 'Activar el modo voz: di «ayuda» para hablar con Sísmico'}
          title={voiceOn ? 'Desactivar modo voz' : 'Activar modo voz (di «ayuda»)'}
        >
          <MicIcon className="ico" size="1em" aria-hidden />
        </button>
      )}
      {/* Aviso del modo voz: se mantiene visible aunque se navegue fuera del mapa,
          porque indica que el micrófono sigue escuchando. */}
      {voiceOn && !open && (listenerError || voiceStatus) && (
        <div className={`voice-status${listenerError ? ' voice-status-error' : ''}`} role="status" aria-live="polite">
          {listenerError ?? voiceStatus}
          {speaking && (
            <button type="button" className="voice-stop" onClick={interruptSpeech} aria-label="Detener la voz de Sísmico"><SquareIcon size={14} aria-hidden /></button>
          )}
        </div>
      )}

      {/* ── Burbuja de atención ── */}
      {showTriggers && showHint && !open && !voiceOn && (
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
                  <div style={{ fontSize: 11, color: listenerError ? 'var(--c-danger-text)' : 'var(--c-brand-text)' }} role="status" aria-live="polite">
                    {voiceOn ? `${listenerError ?? (voiceStatus || 'Modo voz')}` : '● En línea — Monitor sísmico'}
                    {speaking && (
                      <button type="button" className="voice-stop" onClick={interruptSpeech} aria-label="Detener la voz de Sísmico"><SquareIcon className="ico" size="1em" aria-hidden /> Detener</button>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleVoice}
                className={`voice-toggle${voiceOn ? ' voice-toggle-on' : ''}`}
                aria-pressed={voiceOn}
                aria-label={voiceOn ? 'Desactivar el modo voz' : 'Activar el modo voz'}
                title={voiceOn ? 'Desactivar modo voz' : 'Hablar con Sísmico por voz'}
              >
                <MicIcon className="ico" size="1em" aria-hidden />
              </button>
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

            {/* Confirmación del registro: nada se sube hasta que la persona dice «sí» */}
            {awaitingConfirm && !loading && (
              <div className="bot-confirm" role="group" aria-label="Confirmar el registro">
                <button type="button" className="bot-confirm-yes" onClick={() => send('Sí')}>
                  <CircleCheckBigIcon className="ico" size="1em" aria-hidden /> Sí, guardar
                </button>
                <button type="button" className="bot-confirm-no" onClick={() => send('No')}>
                  <PencilIcon className="ico" size="1em" aria-hidden /> No, corregir
                </button>
              </div>
            )}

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
              <button type="submit" className="bot-send" disabled={loading || !input.trim()}><SendHorizontalIcon className="ico" size="1em" aria-hidden /></button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
