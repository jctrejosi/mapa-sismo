/**
 * Servicio de señales de auxilio ("modo buscador").
 *
 * Desacopla la UI del transporte real. Hoy incluye un **simulador** para poder
 * probar la alerta sin hardware; cuando se instale el plugin BLE (o se conecte
 * el ESP32), basta con registrar un `SosTransport`/`SosEmitter` compatible.
 *
 * Ejemplo de transporte BLE futuro:
 *
 *   registerSosTransport({
 *     name: 'BLE',
 *     async start(emit) {
 *       // Ble.initialize({ mode: 'central' })
 *       // Ble.requestLEScan({ services: [SOS_SERVICE] }, r => emit(decode(r)))
 *     },
 *     async stop() { /* Ble.stopLEScan() *\/ },
 *   })
 *
 * El emisor (persona que pide ayuda) usaría `emitSos(...)` desde el flujo de
 * reporte offline para difundir el mensaje.
 */

export type SosSource = 'ble' | 'wifi' | 'audio' | 'sim'

export interface SosMessage {
  id: string
  receivedAt: string
  source: SosSource
  name?: string
  phone?: string
  tipo?: string
  descripcion?: string
  lat?: number
  lng?: number
  rssi?: number
  raw?: string
  /** Ruta del backend a la que reenviar este reporte (cartero del nodo). */
  path?: string
  /** Cuerpo original del reporte (sin imágenes) para el reenvío. */
  payload?: Record<string, unknown>
}

export interface ScanStatus {
  scanning: boolean
  transport: string
  error?: string
}

export interface SosTransport {
  name: string
  start: (emit: (m: SosMessage) => void) => Promise<void>
  stop: () => Promise<void>
}

export interface SosEmitter {
  name: string
  emit: (m: SosMessage) => Promise<void>
  stop?: () => Promise<void>
}

const STORAGE_KEY = 'cr_sos_captured'
const MAX_ITEMS = 100

const captureListeners = new Set<(m: SosMessage) => void>()
const statusListeners = new Set<(s: ScanStatus) => void>()
const changeListeners = new Set<() => void>()

let captured: SosMessage[] = loadCaptured()
let status: ScanStatus = { scanning: false, transport: '—' }
let activeTransports: SosTransport[] = []
let registeredTransports: SosTransport[] = []
let registeredEmitters: SosEmitter[] = []
let registeredEmitter: SosEmitter | null = null
let simTimer: ReturnType<typeof setInterval> | null = null
let demoSeq = 0

// ── Persistencia ──────────────────────────────────────────────────────────

function loadCaptured(): SosMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as SosMessage[]) : []
  } catch {
    return []
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(captured))
  } catch {
    /* almacenamiento lleno o no disponible */
  }
}

function notifyStatus() {
  statusListeners.forEach((l) => l(status))
}

function notifyChanged() {
  changeListeners.forEach((l) => l())
}

// ── Identidad / normalización ─────────────────────────────────────────────

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  } catch {
    /* noop */
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function normalize(input: Partial<SosMessage>): SosMessage {
  return {
    id: input.id || newId(),
    receivedAt: input.receivedAt || new Date().toISOString(),
    source: input.source || 'sim',
    name: input.name,
    phone: input.phone,
    tipo: input.tipo,
    descripcion: input.descripcion,
    lat: input.lat,
    lng: input.lng,
    rssi: input.rssi,
    raw: input.raw,
    path: input.path,
    payload: input.payload,
  }
}

// ── API pública de estado ─────────────────────────────────────────────────

export function onSosCaptured(l: (m: SosMessage) => void): () => void {
  captureListeners.add(l)
  return () => {
    captureListeners.delete(l)
  }
}

export function onScanStatus(l: (s: ScanStatus) => void): () => void {
  statusListeners.add(l)
  l(status)
  return () => {
    statusListeners.delete(l)
  }
}

export function onCapturedChanged(l: () => void): () => void {
  changeListeners.add(l)
  return () => {
    changeListeners.delete(l)
  }
}

export function getCaptured(): SosMessage[] {
  return captured
}

export function getScanStatus(): ScanStatus {
  return status
}

export function clearCaptured() {
  captured = []
  persist()
  notifyChanged()
}

/** Permite enchufar un transporte real (BLE, ESP32, audio…). */
export function registerSosTransport(t: SosTransport | null) {
  registeredTransports = t ? [t] : []
}

/**
 * Suma un transporte sin reemplazar los ya registrados: en el modo buscador
 * conviven BLE y la red local del nodo.
 */
export function addSosTransport(t: SosTransport) {
  registeredTransports = [...registeredTransports.filter((x) => x.name !== t.name), t]
}

export function removeSosTransport(name: string) {
  registeredTransports = registeredTransports.filter((x) => x.name !== name)
}

/** Permite enchufar un emisor real (para el flujo de reporte offline). */
export function registerSosEmitter(e: SosEmitter | null) {
  registeredEmitters = e ? [e] : []
}

/** Suma un emisor: el SOS sale por BLE y por la red del nodo a la vez. */
export function addSosEmitter(e: SosEmitter) {
  registeredEmitters = [...registeredEmitters.filter((x) => x.name !== e.name), e]
}

// ── Captura ───────────────────────────────────────────────────────────────

/** Inserta una señal captada (deduplicando por id) y dispara la alerta. */
export function pushSosMessage(input: Partial<SosMessage>): SosMessage {
  const msg = normalize(input)
  const previo = captured.find((m) => m.id === msg.id)

  if (previo) {
    // La misma señal llega varias veces (el emisor la repite). Se descarta,
    // salvo que ahora traiga algo que antes no: el caso típico es el GPS, que
    // a veces resuelve la posición unos segundos después de que el SOS salió.
    const ganaUbicacion = typeof msg.lat === 'number' && typeof previo.lat !== 'number'
    const ganaTexto = !!msg.descripcion && !previo.descripcion
    if (!ganaUbicacion && !ganaTexto) return previo

    const actualizado: SosMessage = { ...previo, ...msg, receivedAt: previo.receivedAt }
    captured = captured.map((m) => (m.id === msg.id ? actualizado : m))
    persist()
    notifyChanged()
    captureListeners.forEach((l) => l(actualizado))
    return actualizado
  }

  captured = [msg, ...captured].slice(0, MAX_ITEMS)
  persist()
  notifyChanged()
  captureListeners.forEach((l) => l(msg))
  return msg
}

// ── Escaneo ───────────────────────────────────────────────────────────────

export async function startScan(opts: { allowSimulator?: boolean } = {}): Promise<ScanStatus> {
  if (status.scanning) return status

  const transports = registeredTransports.length
    ? registeredTransports
    : opts.allowSimulator
      ? [simulatorTransport]
      : []

  if (transports.length === 0) {
    status = {
      scanning: false,
      transport: '—',
      error: 'Bluetooth no disponible. Actívalo e inténtalo de nuevo.',
    }
    notifyStatus()
    return status
  }

  const started: SosTransport[] = []
  const errors: string[] = []
  for (const transport of transports) {
    try {
      await transport.start(pushSosMessage)
      started.push(transport)
    } catch (e) {
      errors.push(`${transport.name}: ${String(e)}`)
    }
  }

  activeTransports = started
  status = {
    // Con al menos un transporte activo la búsqueda sigue siendo válida.
    scanning: started.length > 0,
    transport: (started.length ? started : transports).map((t) => t.name).join(' + '),
    error: errors.length ? errors.join(' · ') : undefined,
  }
  notifyStatus()
  return status
}

export async function stopScan(): Promise<ScanStatus> {
  for (const transport of activeTransports) {
    try {
      await transport.stop()
    } catch {
      /* noop */
    }
  }
  activeTransports = []
  status = { scanning: false, transport: status.transport }
  notifyStatus()
  return status
}

// ── Emisión (persona que pide ayuda) ──────────────────────────────────────

/**
 * Difunde un mensaje de auxilio. En el flujo offline se llamará cuando el
 * reporte quede en espera. Sin transporte real configurado devuelve error.
 */
export async function emitSos(input: Partial<SosMessage>): Promise<{ ok: boolean; error?: string }> {
  if (!registeredEmitters.length) {
    return { ok: false, error: 'Sin transporte de emisión (BLE/ESP32) configurado' }
  }

  // Un mismo id para todos los canales: la deduplicación es por id.
  const msg = normalize(input)
  const errors: string[] = []

  // En paralelo: un transporte lento (p. ej. el nodo esperando GPS) no debe
  // retrasar a los demás.
  const resultados = await Promise.all(
    registeredEmitters.map(async (emitter) => {
      try {
        await emitter.emit(msg)
        return null
      } catch (e) {
        return `${emitter.name}: ${String(e)}`
      }
    }),
  )
  const delivered = resultados.filter((r) => r === null).length
  resultados.forEach((r) => { if (r) errors.push(r) })

  return delivered > 0 ? { ok: true } : { ok: false, error: errors.join(' · ') }
}

/** Detiene las balizas de auxilio en todos los emisores. */
export async function stopEmitSos(): Promise<void> {
  for (const emitter of registeredEmitters) {
    if (!emitter.stop) continue
    try {
      await emitter.stop()
    } catch {
      /* noop */
    }
  }
}

// ── Protocolo de emergencia ──────────────────────────────────────────────

export type EmergencyState = 'idle' | 'active' | 'acknowledged'

export interface EmergencyStatus {
  state: EmergencyState
  startedAt?: string
  acknowledgedAt?: string
  helperId?: string
}

let emergency: EmergencyStatus = { state: 'idle' }
const emergencyListeners = new Set<(s: EmergencyStatus) => void>()

function notifyEmergency() {
  emergencyListeners.forEach((l) => l(emergency))
}

export function getEmergency(): EmergencyStatus {
  return emergency
}

export function onEmergencyStatus(l: (s: EmergencyStatus) => void): () => void {
  emergencyListeners.add(l)
  l(emergency)
  return () => {
    emergencyListeners.delete(l)
  }
}

/** Activa el protocolo: emite la baliza de ayuda hasta recibir un ACK. */
export async function startEmergency(
  input: Partial<SosMessage>,
): Promise<{ ok: boolean; error?: string }> {
  if (emergency.state === 'active') return { ok: true }

  const res = await emitSos(input)
  if (res.ok) {
    emergency = { state: 'active', startedAt: new Date().toISOString() }
    notifyEmergency()
  }
  return res
}

/** Detiene el protocolo manualmente. */
export async function stopEmergency(): Promise<void> {
  await stopEmitSos()
  emergency = { state: 'idle' }
  notifyEmergency()
}

/** Un dispositivo cercano con la app recibió la alerta. */
export function markEmergencyAcknowledged(helperId?: string): void {
  if (emergency.state !== 'active') return

  emergency = {
    ...emergency,
    state: 'acknowledged',
    acknowledgedAt: new Date().toISOString(),
    helperId,
  }
  notifyEmergency()
  void stopEmitSos()
}

// ── Simulador ─────────────────────────────────────────────────────────────

const DEMO_TEXTOS = [
  'Estamos atrapados en el segundo piso, hay dos personas heridas.',
  'Necesitamos agua y medicamentos para un adulto mayor.',
  'Edificio con grietas, no podemos salir por la escalera.',
  'Hay un niño con fiebre; requerimos atención médica urgente.',
]

function makeDemoMessage(): SosMessage {
  demoSeq += 1
  const baseLat = 5.06889
  const baseLng = -75.51738
  return normalize({
    id: `sim-${demoSeq}-${Date.now()}`,
    source: 'sim',
    tipo: 'Auxilio',
    descripcion: DEMO_TEXTOS[demoSeq % DEMO_TEXTOS.length],
    lat: baseLat + (Math.random() - 0.5) * 0.01,
    lng: baseLng + (Math.random() - 0.5) * 0.01,
    rssi: -40 - Math.floor(Math.random() * 50),
  })
}

/** Inserta una señal de ejemplo (para probar la alerta). */
export function simulateIncoming(): SosMessage {
  return pushSosMessage(makeDemoMessage())
}

function stopSimulator() {
  if (simTimer) {
    clearInterval(simTimer)
    simTimer = null
  }
}

const simulatorTransport: SosTransport = {
  name: 'simulador',
  async start(emit) {
    stopSimulator()
    // Una señal cada 12 s mientras el modo buscador esté activo.
    simTimer = setInterval(() => emit(makeDemoMessage()), 12000)
  },
  async stop() {
    stopSimulator()
  },
}
