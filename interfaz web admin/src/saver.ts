/**
 * Modo ahorro (batería y datos).
 *
 * Preferencia de la persona:
 * - `auto`: se activa solo si el navegador lo indica (ver `detect`).
 * - `on` / `off`: la persona lo fuerza con el botón.
 *
 * Qué detecta (solo donde el navegador lo expone; Safari/iPhone no expone
 * ninguna de estas señales, ahí funciona el botón manual):
 * - `navigator.connection.saveData`: ahorro de datos activado.
 * - `navigator.connection.effectiveType` 2g / slow-2g: red muy lenta.
 * - `prefers-reduced-data`: ahorro de datos del sistema.
 * - `navigator.getBattery()`: batería ≤ 20 % y sin cargar.
 *
 * Efecto: `data-saver="on"` en <html>. index.css quita animaciones y
 * desenfoques con ese atributo; `SaverImg` difiere las fotos y el mapa
 * principal carga menos teselas (ver `mapPerformanceOptions`).
 * index.html aplica lo mismo antes de pintar con un script en línea.
 */
export type SaverPreference = 'auto' | 'on' | 'off'

const STORAGE_KEY = 'cr_saver'
const LOW_BATTERY_LEVEL = 0.2
const SLOW_NETWORKS = ['slow-2g', '2g']

interface NetworkInformationLike {
  saveData?: boolean
  effectiveType?: string
  addEventListener?: (type: 'change', listener: () => void) => void
}
interface BatteryLike {
  level: number
  charging: boolean
  addEventListener: (type: string, listener: () => void) => void
}

const listeners = new Set<() => void>()
let preference: SaverPreference = readPreference()
let reasons: readonly string[] = []

function readPreference(): SaverPreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'on' || stored === 'off') return stored
  } catch {
    /* almacenamiento bloqueado: se queda en automático */
  }
  return 'auto'
}

function connection(): NetworkInformationLike | undefined {
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection
}

/** Motivos por los que el navegador pide ahorrar (vacío si no hay ninguno o no se puede saber). */
function detectNetworkReasons(): string[] {
  const found: string[] = []
  const conn = connection()
  if (conn?.saveData) found.push('ahorro de datos')
  if (conn?.effectiveType && SLOW_NETWORKS.includes(conn.effectiveType)) found.push('red lenta')
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-data: reduce)').matches) found.push('ahorro de datos del sistema')
  return found
}

let networkReasons: string[] = detectNetworkReasons()
let lowBattery = false

function recompute(): void {
  reasons = [...networkReasons, ...(lowBattery ? ['batería baja'] : [])]
  applyToDocument()
  listeners.forEach(listener => listener())
}

export function isSaverOn(): boolean {
  if (preference === 'on') return true
  if (preference === 'off') return false
  return reasons.length > 0
}

export function getSaverPreference(): SaverPreference {
  return preference
}

/** Motivos detectados automáticamente (para explicarlo en la interfaz). */
export function getSaverReasons(): readonly string[] {
  return reasons
}

export function setSaverPreference(next: SaverPreference): void {
  preference = next
  try {
    if (next === 'auto') localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* sin almacenamiento la elección dura solo esta sesión */
  }
  recompute()
}

const NEXT: Record<SaverPreference, SaverPreference> = { auto: 'on', on: 'off', off: 'auto' }
export function nextSaverPreference(current: SaverPreference): SaverPreference {
  return NEXT[current]
}

export function subscribeSaver(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Foto instantánea estable para useSyncExternalStore. */
export function getSaverSnapshot(): string {
  return `${preference}|${isSaverOn() ? 1 : 0}|${reasons.join(',')}`
}

function applyToDocument(): void {
  const root = document.documentElement
  if (isSaverOn()) root.setAttribute('data-saver', 'on')
  else root.removeAttribute('data-saver')
}

/**
 * Opciones de Leaflet para un mapa más ligero (menos teselas y sin animaciones).
 * Se leen al crear el mapa: al activar el ahorro, aplican al volver a abrir el mapa.
 */
export function mapPerformanceOptions(): { map: Record<string, boolean>; tiles: Record<string, boolean | number> } {
  if (!isSaverOn()) return { map: {}, tiles: {} }
  return {
    map: { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false },
    tiles: { updateWhenIdle: true, keepBuffer: 0 },
  }
}

function startWatching(): void {
  const conn = connection()
  conn?.addEventListener?.('change', () => {
    networkReasons = detectNetworkReasons()
    recompute()
  })
  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(prefers-reduced-data: reduce)').addEventListener?.('change', () => {
      networkReasons = detectNetworkReasons()
      recompute()
    })
  }
  const getBattery = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery
  if (typeof getBattery === 'function') {
    getBattery
      .call(navigator)
      .then(battery => {
        const update = () => {
          lowBattery = !battery.charging && battery.level <= LOW_BATTERY_LEVEL
          recompute()
        }
        battery.addEventListener('levelchange', update)
        battery.addEventListener('chargingchange', update)
        update()
      })
      .catch(() => {
        /* sin permiso de batería: se ignora */
      })
  }
}

if (typeof window !== 'undefined') {
  recompute()
  startWatching()
}
