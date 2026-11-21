import { Capacitor } from '@capacitor/core'
import { CapacitorWifi } from '@capgo/capacitor-wifi'
import { SosBeacon } from './sosNative'

/**
 * Red local de emergencia levantada por el nodo ESP32 ("sismico").
 *
 * Los teléfonos con la APK se unen automáticamente:
 *   1. La red se registra como *sugerencia* del sistema (Android 10+), así que
 *      el teléfono se une solo cada vez que el nodo está cerca, sin diálogos.
 *   2. Si el nodo ya está en el aire, se intenta la unión inmediata.
 *   3. Se mantiene la red móvil como ruta por defecto: la red del nodo no tiene
 *      internet, así que el teléfono sigue sincronizando el backend por datos.
 */

export const SISMICO_SSID = 'sismico'
export const SISMICO_PASSWORD = 'sismico123'

/** IP fija del nodo dentro de su propia red. */
export const NODE_BASE_URL = 'http://192.168.4.1'

export type SismicoState =
  | 'unsupported' // no estamos en un dispositivo nativo
  | 'already' // ya estaba conectado
  | 'connected' // se unió ahora
  | 'registered' // quedó guardada; se unirá cuando el nodo aparezca
  | 'wifi-off' // el WiFi del teléfono está apagado
  | 'error'

export interface SismicoResult {
  ok: boolean
  state: SismicoState
  ssid?: string
  message?: string
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function safeSsid(): Promise<string> {
  try {
    const { ssid } = await CapacitorWifi.getSsid()
    return ssid ?? ''
  } catch {
    // Sin conexión WiFi o sin permiso de ubicación: no es un error fatal.
    return ''
  }
}

/** ¿El teléfono está ahora mismo en la red del nodo? */
export async function isOnSismico(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  return (await safeSsid()) === SISMICO_SSID
}

/** URL del nodo para un endpoint concreto, p. ej. nodeUrl('/api/status'). */
export function nodeUrl(path = '/'): string {
  return `${NODE_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

/** ¿El nodo aparece en un escaneo cercano? (best-effort, sin bloquear) */
async function isSismicoVisible(): Promise<boolean> {
  try {
    try {
      await CapacitorWifi.startScan()
      await delay(1200)
    } catch {
      /* Android puede responder con el último escaneo en caché */
    }
    const { networks } = await CapacitorWifi.getAvailableNetworks()
    return networks.some((network) => network.ssid === SISMICO_SSID)
  } catch {
    return false
  }
}

/**
 * Asegura la unión a la red "sismico".
 *
 * La primera vez el sistema puede pedir confirmación (política de Android);
 * después la unión es automática porque la red queda como sugerencia.
 */
export async function ensureSismicoNetwork(
  options: { timeoutMs?: number; bind?: boolean } = {},
): Promise<SismicoResult> {
  if (!Capacitor.isNativePlatform()) return { ok: false, state: 'unsupported' }

  const timeoutMs = options.timeoutMs ?? 10_000

  try {
    const { enabled } = await CapacitorWifi.isEnabled()
    const current = await safeSsid()
    if (!enabled) return { ok: false, state: 'wifi-off', ssid: current }
    if (current === SISMICO_SSID) return { ok: true, state: 'already', ssid: current }

    // Sugerencia del sistema: se registra siempre (es idempotente). Con esto
    // el teléfono se une solo cuando el nodo está cerca, sin pedir contraseña.
    await registrarSugerencia()

    // Sólo intentamos la unión inmediata si el nodo está visible: pedir una red
    // que no existe abre un diálogo del sistema "no encontrada".
    const visible = await isSismicoVisible()
    if (!visible) {
      return {
        ok: true,
        state: 'registered',
        message: 'Red guardada: el teléfono se unirá cuando detecte el nodo.',
      }
    }

    // Unión inmediata. En Android 10+ puede salir un diálogo del sistema la
    // primera vez (política de Android para redes sin internet).
    let attemptError: string | undefined
    try {
      await CapacitorWifi.connect({
        ssid: SISMICO_SSID,
        password: SISMICO_PASSWORD,
        // true = todo el tráfico de la app va al nodo (útil en modo SOS puro);
        // false = sólo se usa la ruta local y los datos siguen para el backend.
        autoRouteTraffic: options.bind ?? false,
      })
    } catch (error) {
      attemptError = error instanceof Error ? error.message : String(error)
    }

    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if ((await safeSsid()) === SISMICO_SSID) {
        return { ok: true, state: 'connected', ssid: SISMICO_SSID }
      }
      await delay(600)
    }

    return {
      ok: true,
      state: 'registered',
      message: attemptError ?? 'Red guardada: el teléfono se unirá cuando detecte el nodo.',
    }
  } catch (error) {
    return {
      ok: false,
      state: 'error',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

let sugerenciaRegistrada = false

/**
 * Guarda la red del nodo como sugerencia del sistema (Android 10+).
 *
 * No se usa `CapacitorWifi.addNetwork`: en Android 10+ ese plugin abre la
 * pantalla de «agregar red», y de ahí viene el diálogo que pedía la contraseña
 * a mano. La sugerencia nativa no muestra ninguna UI.
 */
export async function registrarSugerencia(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  if (sugerenciaRegistrada) return true
  try {
    const r = await SosBeacon.addWifiSuggestion({ ssid: SISMICO_SSID, password: SISMICO_PASSWORD })
    sugerenciaRegistrada = r.ok
    if (r.ok) console.log('[sismico] red registrada como sugerencia del sistema')
    return r.ok
  } catch (e) {
    console.log('[sismico] no se pudo registrar la sugerencia:', e)
    return false
  }
}

let watchTimer: ReturnType<typeof setInterval> | null = null

/**
 * Vigila el nodo mientras la app está abierta: en cuanto aparece y no estamos
 * en su red, se intenta la unión (una vez por minuto para no encadenar
 * diálogos del sistema).
 */
export function startSismicoWatch(): void {
  if (!Capacitor.isNativePlatform() || watchTimer) return
  void registrarSugerencia()
  watchTimer = setInterval(() => {
    void (async () => {
      if (await isOnSismico()) return
      if (!(await isSismicoVisible())) return
      const r = await ensureSismicoNetwork({ timeoutMs: 8000 })
      if (r.state === 'connected') console.log('[sismico] unido por vigilancia')
    })()
  }, 60_000)
}

export function stopSismicoWatch(): void {
  if (watchTimer) {
    clearInterval(watchTimer)
    watchTimer = null
  }
}

/** Suelta la red del nodo (p. ej. para forzar el regreso a datos móviles). */
export async function releaseSismicoNetwork(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await CapacitorWifi.disconnect()
  } catch {
    /* noop */
  }
}

let lastAttempt = 0

/**
 * Unión automática al arrancar / al volver a primer plano.
 * Se evita repetir el intento si ya se hizo hace menos de un minuto.
 */
export async function autoJoinSismico(options: { force?: boolean } = {}): Promise<SismicoResult | null> {
  if (!Capacitor.isNativePlatform()) return null
  if (!options.force && Date.now() - lastAttempt < 60_000) return null
  lastAttempt = Date.now()

  const result = await ensureSismicoNetwork()
  console.log(`[sismico] red local: ${result.state}`, result.message ?? '')
  return result
}

/** Comprueba que el nodo responde (timeout corto, no bloquea la UI). */
export async function pingNode(timeoutMs = 2500): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(nodeUrl('/api/status'), { signal: controller.signal })
    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
