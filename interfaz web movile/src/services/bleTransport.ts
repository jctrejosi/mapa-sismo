import { Capacitor } from '@capacitor/core'
import { BleClient } from '@capacitor-community/bluetooth-le'
import {
  addSosTransport,
  addSosEmitter,
  markEmergencyAcknowledged,
  startEmergency,
  type SosMessage,
} from './sosBeacon'
import { SosBeacon } from './sosNative'

/** UUIDs del servicio/características de auxilio (compartidos con el nativo). */
export const SOS_SERVICE = 'b7a1e5c0-5e2a-4c9a-9f3e-1a2b3c4d5e6f'
export const SOS_PAYLOAD_CHARACTERISTIC = 'b7a1e5c1-5e2a-4c9a-9f3e-1a2b3c4d5e6f'
export const SOS_ACK_CHARACTERISTIC = 'b7a1e5c2-5e2a-4c9a-9f3e-1a2b3c4d5e6f'

/**
 * Límite del payload en el anuncio/GATT. Mantenerlo bajo evita fragmentación
 * en lecturas BLE con MTU pequeño; la descripción se recorta si hace falta.
 */
const MAX_PAYLOAD = 180
const RECONNECT_COOLDOWN_MS = 15000

const seen = new Map<string, number>()
let scannerInstalled = false
let emitterInstalled = false
let btInitialized = false

/**
 * Asegura que BLE esté inicializado y Bluetooth encendido antes de emitir.
 * En Android, si está apagado, muestra el diálogo del sistema para activarlo.
 */
async function ensureBluetooth(): Promise<void> {
  if (!btInitialized) {
    await BleClient.initialize()
    btInitialized = true
  }

  let enabled = true
  try {
    enabled = await BleClient.isEnabled()
  } catch {
    enabled = true
  }

  if (!enabled) {
    try {
      await BleClient.requestEnable()
    } catch {
      /* iOS no permite activarlo desde la app */
    }
    await new Promise((resolve) => setTimeout(resolve, 700))
    try {
      enabled = await BleClient.isEnabled()
    } catch {
      enabled = true
    }
  }

  if (!enabled) {
    throw new Error('Activa Bluetooth para usar el SOS')
  }
}

function getHelperId(): string {
  try {
    let v = localStorage.getItem('cr_helper_id')
    if (!v) {
      v = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      localStorage.setItem('cr_helper_id', v)
    }
    return v
  } catch {
    return 'helper'
  }
}

function buildPayload(m: SosMessage): string {
  let desc = (m.descripcion ?? '').slice(0, 120)

  for (let i = 0; i < 12; i++) {
    const candidate = JSON.stringify({
      id: m.id,
      tipo: m.tipo,
      descripcion: desc,
      lat: m.lat,
      lng: m.lng,
      name: m.name,
      phone: m.phone,
      ts: m.receivedAt,
    })
    if (candidate.length <= MAX_PAYLOAD) return candidate
    if (!desc) break
    desc = desc.slice(0, Math.max(0, desc.length - 16))
  }

  return JSON.stringify({ id: m.id, tipo: m.tipo, lat: m.lat, lng: m.lng })
}

async function sendAck(deviceId: string): Promise<void> {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ ack: true, helperId: getHelperId(), ts: new Date().toISOString() }),
  )
  await BleClient.write(
    deviceId,
    SOS_SERVICE,
    SOS_ACK_CHARACTERISTIC,
    new DataView(bytes.buffer),
  )
}

async function onScan(result: any, emit: (m: SosMessage) => void): Promise<void> {
  const deviceId: string | undefined = result?.device?.deviceId
  if (!deviceId) return

  const now = Date.now()
  if (now - (seen.get(deviceId) ?? 0) < RECONNECT_COOLDOWN_MS) return
  seen.set(deviceId, now)

  try {
    await BleClient.connect(deviceId, () => { /* desconexión */ })
    const value = await BleClient.read(deviceId, SOS_SERVICE, SOS_PAYLOAD_CHARACTERISTIC)

    // Confirmar al emisor que un dispositivo cercano recibió la alerta.
    try {
      await sendAck(deviceId)
    } catch (e) {
      console.warn('[BLE] no se pudo enviar ACK', e)
    }

    await BleClient.disconnect(deviceId)

    const text = new TextDecoder().decode(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    )
    const obj = JSON.parse(text) as Record<string, unknown>

    emit({
      id: String(obj.id ?? deviceId),
      receivedAt: new Date().toISOString(),
      source: 'ble',
      tipo: typeof obj.tipo === 'string' ? obj.tipo : undefined,
      descripcion: typeof obj.descripcion === 'string' ? obj.descripcion : undefined,
      lat: typeof obj.lat === 'number' ? obj.lat : undefined,
      lng: typeof obj.lng === 'number' ? obj.lng : undefined,
      name: typeof obj.name === 'string' ? obj.name : undefined,
      phone: typeof obj.phone === 'string' ? obj.phone : undefined,
      rssi: typeof result?.rssi === 'number' ? result.rssi : undefined,
      raw: text,
    })
  } catch (e) {
    console.warn('[BLE] no se pudo leer la señal', e)
    try {
      await BleClient.disconnect(deviceId)
    } catch {
      /* noop */
    }
  }
}

/**
 * Instala el emisor (baliza) y los disparadores de emergencia. No inicializa el
 * escaneo central, así que puede llamarse al arrancar sin pedir permisos de
 * ubicación/escaneo.
 */
export async function installSosEmitter(): Promise<void> {
  if (emitterInstalled) return
  if (!Capacitor.isNativePlatform()) return
  emitterInstalled = true

  // add* para no borrar otros canales ya registrados (p. ej. el nodo WiFi).
  addSosEmitter({
    name: 'BLE',
    async emit(m) {
      await ensureBluetooth()
      // Se detiene antes de volver a anunciar: así el anuncio y la característica
      // GATT quedan con el payload nuevo (p. ej. cuando el GPS resuelve la
      // posición unos segundos después) y el buscador lo lee al reconectar.
      await SosBeacon.stopAdvertising().catch(() => { /* no estaba anunciando */ })
      await SosBeacon.startAdvertising({ payload: buildPayload(m) })
    },
    async stop() {
      await SosBeacon.stopAdvertising()
    },
  })

  // ACK del dispositivo cercano -> cerrar el protocolo de emergencia.
  try {
    await SosBeacon.addListener('acknowledged', (data: any) => {
      markEmergencyAcknowledged(typeof data?.helperId === 'string' ? data.helperId : undefined)
    })
  } catch (e) {
    console.warn('[SOS] listener acknowledged no disponible', e)
  }

  // Triple apagado de pantalla (aproximación al triple toque del botón de bloqueo).
  try {
    await SosBeacon.addListener('powerTriple', () => {
      void startEmergency({ tipo: 'Auxilio', descripcion: 'Necesito ayuda' })
    })
    await SosBeacon.startPowerGesture()
  } catch (e) {
    console.warn('[SOS] gesto de power no disponible', e)
  }
}

/**
 * Instala el transporte BLE real de escaneo (central). Debe llamarse al entrar
 * en el modo buscador. Devuelve error si BLE no está disponible.
 */
export async function installBleTransport(): Promise<{ ok: boolean; error?: string }> {
  if (scannerInstalled) return { ok: true }
  if (!Capacitor.isNativePlatform()) return { ok: false, error: 'Solo en app nativa' }

  try {
    await BleClient.initialize()

    try {
      const enabled = await BleClient.isEnabled()
      if (!enabled) await BleClient.requestEnable()
    } catch {
      /* requestEnable no existe en iOS */
    }

    await installSosEmitter()

    addSosTransport({
      name: 'BLE',
      async start(emit) {
        await BleClient.requestLEScan(
          { services: [SOS_SERVICE], allowDuplicates: false },
          (result: any) => {
            void onScan(result, emit)
          },
        )
      },
      async stop() {
        await BleClient.stopLEScan()
      },
    })

    scannerInstalled = true
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}
