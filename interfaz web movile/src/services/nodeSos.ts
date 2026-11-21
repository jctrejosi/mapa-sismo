import { API_URL } from '../api/client'
import {
  addSosEmitter,
  addSosTransport,
  type SosEmitter,
  type SosMessage,
  type SosTransport,
} from './sosBeacon'
import { isOnSismico, nodeUrl } from './wifiNetwork'
import { posicionActual } from './ubicacion'

/**
 * Puente APK ↔ nodo ESP32 ("sismico").
 *
 * Cubre las tres funciones del modo sin conexión:
 *   1. EMITIR: el SOS se guarda en el nodo (cola persistente) además de salir
 *      por BLE.
 *   2. RECIBIR: el modo buscador sondea el nodo cada 3 s y dispara la misma
 *      alerta que una señal BLE.
 *   3. CARTERO: cuando hay internet, recoge la cola del nodo, la sube al
 *      backend y confirma (`ack`) para no duplicar.
 *
 * El nodo usa el mismo `id` que el mensaje BLE, así que una misma señal vista
 * por los dos canales se deduplica en una sola alerta.
 */

const SEEN_KEY = 'cr_node_seen'
const MAX_SEEN = 200
const POLL_MS = 3000
const SYNC_MS = 45_000

export interface NodeMessage {
  id: string
  kind?: string
  lat?: number
  lng?: number
  ts?: number
  msg?: string
  tipo?: string
  descripcion?: string
  path?: string
  payload?: unknown
  seq?: number
  fwd?: number
  att?: number
}

// ── HTTP contra el nodo ──────────────────────────────────────────────────

async function nodeFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 5000,
): Promise<Response | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(nodeUrl(path), { cache: 'no-store', ...init, signal: controller.signal })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchNodeMessages(limit = 20): Promise<NodeMessage[] | null> {
  const res = await nodeFetch(`/api/sos?limit=${limit}`)
  if (!res || !res.ok) return null
  const data = (await res.json().catch(() => null)) as { items?: NodeMessage[] } | null
  return Array.isArray(data?.items) ? data.items : []
}

export async function ackNodeMessage(id: string): Promise<boolean> {
  const res = await nodeFetch('/api/sos/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  return !!res?.ok
}

// ── Deduplicación de lo ya alertado ──────────────────────────────────────

function loadSeen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

function rememberSeen(ids: string[]): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-MAX_SEEN)))
  } catch {
    /* almacenamiento lleno */
  }
}

function toSosMessage(item: NodeMessage): SosMessage {
  return {
    // Mismo id que el canal BLE: si llega por los dos, es una sola alerta.
    id: item.id,
    source: 'wifi',
    tipo: item.tipo || (item.kind === 'sos' ? 'Auxilio' : item.kind),
    descripcion: item.descripcion || item.msg,
    lat: typeof item.lat === 'number' ? item.lat : undefined,
    lng: typeof item.lng === 'number' ? item.lng : undefined,
    receivedAt: item.ts ? new Date(Number(item.ts)).toISOString() : new Date().toISOString(),
    raw: JSON.stringify(item),
  }
}

// ── 1) Emisor: el SOS entra al nodo ──────────────────────────────────────

export const nodeEmitter: SosEmitter = {
  name: 'WiFi (nodo)',
  async emit(message: SosMessage) {
    if (!(await isOnSismico())) throw new Error('sin red sismico')

    // El nodo guarda el mensaje de forma permanente (hasta que un cartero lo
    // suba), así que vale la pena esperar unos segundos al GPS si el SOS salió
    // sin ubicación: el buscador recibirá el punto exacto y no sólo el RSSI.
    let lat = message.lat
    let lng = message.lng
    if (typeof lat !== 'number' || typeof lng !== 'number') {
      const propia = await posicionActual(12_000)
      if (propia) {
        lat = propia.lat
        lng = propia.lng
      }
    }

    const doc: Record<string, unknown> = {
      id: message.id,
      kind: 'sos',
      lat,
      lng,
      ts: Date.parse(message.receivedAt) || Date.now(),
      tipo: message.tipo,
      descripcion: message.descripcion,
      msg: message.descripcion,
      // Ruta y cuerpo del reporte: el cartero los sube al backend después.
      path: message.path,
      payload: message.payload,
    }

    // El nodo rechaza cuerpos > 2 KB: si el reporte es muy grande, se manda
    // sólo la señal mínima (ubicación + texto) y el cuerpo queda en el teléfono.
    if (JSON.stringify(doc).length > 1800) {
      delete doc.payload
    }

    const res = await nodeFetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    })

    if (!res || !res.ok) throw new Error(`nodo HTTP ${res?.status ?? 'sin respuesta'}`)
  },
}

// ── 2) Receptor: el buscador sondea el nodo ──────────────────────────────

let pollTimer: ReturnType<typeof setInterval> | null = null

export const nodeTransport: SosTransport = {
  name: 'WiFi (nodo)',
  async start(emit) {
    if (pollTimer) return

    const seen = new Set(loadSeen())
    const tick = async () => {
      // Sin red del nodo no hay error: el escaneo sigue armado y se activa
      // solo en cuanto el teléfono se una a "sismico".
      if (!(await isOnSismico())) return
      const items = await fetchNodeMessages(20)
      if (!items) return
      let changed = false
      for (const item of items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        changed = true
        emit(toSosMessage(item))
      }
      if (changed) rememberSeen([...seen])
    }

    await tick()
    pollTimer = setInterval(() => {
      void tick()
    }, POLL_MS)
  },
  async stop() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  },
}

/** Registra el nodo como canal de emisión y de escucha. */
export function installNodeSos(): void {
  addSosTransport(nodeTransport)
  addSosEmitter(nodeEmitter)
}

// ── 3) Cartero: subir la cola del nodo al backend ────────────────────────

export interface SyncResult {
  ok: boolean
  uploaded: number
  pending: number
  error?: string
}

function publicFields(item: NodeMessage): Record<string, unknown> {
  const { seq, rx, fwd, att, ...rest } = item as NodeMessage & { rx?: number }
  void seq
  void rx
  void fwd
  void att
  return rest
}

async function uploadToBackend(item: NodeMessage, path: string): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Misma clave que usa el nodo: el backend puede deduplicar.
        'X-Idempotency-Key': item.id,
      },
      body: JSON.stringify(item.payload ?? publicFields(item)),
      signal: controller.signal,
    })
    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Recoge la cola del nodo y la sube al backend.
 * Sólo se confirman (`ack`) los mensajes que el backend aceptó: si falla, se
 * quedan en el nodo para el siguiente intento o para otro teléfono.
 */
export async function drainNodeQueue(): Promise<SyncResult> {
  if (!(await isOnSismico())) {
    return { ok: false, uploaded: 0, pending: 0, error: 'no estás en la red sismico' }
  }

  const items = await fetchNodeMessages(20)
  if (items === null) {
    return { ok: false, uploaded: 0, pending: 0, error: 'nodo inalcanzable' }
  }
  if (!items.length) return { ok: true, uploaded: 0, pending: 0 }

  let uploaded = 0
  let pending = 0
  let lastError: string | undefined

  for (const item of items) {
    const path = typeof item.path === 'string' && item.path.startsWith('/') ? item.path : ''
    if (!path) {
      // SOS sin ruta destino: se queda para que lo vea otro buscador.
      pending++
      continue
    }

    if (await uploadToBackend(item, path)) {
      await ackNodeMessage(item.id)
      uploaded++
    } else {
      pending++
      lastError = `no se pudo subir ${item.id}`
    }
  }

  return { ok: !lastError, uploaded, pending, error: lastError }
}

let syncTimer: ReturnType<typeof setInterval> | null = null

/** Arranca el cartero periódico (sólo actúa si estás en la red del nodo). */
export function startNodeSync(): void {
  if (syncTimer) return

  const run = async () => {
    if (!(await isOnSismico())) return
    const res = await drainNodeQueue()
    if (res.uploaded > 0) {
      console.log(`[nodo] ${res.uploaded} mensajes subidos al backend`)
    } else if (!res.ok) {
      console.log(`[nodo] ${res.error ?? 'sin cambios'} (pendientes: ${res.pending})`)
    }
  }

  void run()
  syncTimer = setInterval(() => {
    void run()
  }, SYNC_MS)
}
