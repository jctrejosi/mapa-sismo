/**
 * Funcionamiento sin conexión (el mismo archivo vive en "interfaz web" e
 * "interfaz web movile"; mantén ambos iguales).
 *
 * 1. Datos: se guarda la última copia de los listados para mostrar el mapa
 *    aunque no haya red.
 * 2. Cola: los reportes que no se pudieron enviar (sector, necesidad, daño)
 *    quedan en el teléfono y el store los reenvía cuando vuelve la red.
 *    Un sector creado sin red recibe un id temporal negativo; la necesidad que
 *    lo usa se envía después con el id real.
 *
 * shortcut: localStorage (~5 MB) en vez de IndexedDB; alcanza para decenas de
 * reportes con foto comprimida. Pasar a IndexedDB si se llena.
 */

export const PENDIENTE = 'PENDIENTE'

/** Respuesta del bot sin red: el asistente (DeepSeek) necesita internet; los formularios no. */
export const SIN_RED_BOT =
  'Estás sin conexión y no puedo responderte ahora. Usa «Necesito ayuda» o «Reportar daños» en el mapa: ' +
  'tu reporte se guarda en el teléfono y se envía solo cuando vuelva la señal.'

export type TipoPendiente = 'sector' | 'necesidad' | 'dano'

export interface Pendiente {
  id: string
  tipo: TipoPendiente
  body: Record<string, any>
  /** Id temporal (negativo) del sector creado sin red. */
  tempId?: number
  creado: string
}

const K_DATOS = 'cr_datos_offline'
const K_COLA = 'cr_pendientes'
const K_IDS = 'cr_pendientes_ids'

function leer<T>(key: string, vacio: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : vacio
  } catch {
    return vacio
  }
}

function escribir(key: string, valor: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(valor))
    return true
  } catch {
    return false
  }
}

// ── Última copia de los datos ───────────────────────────────────────────────

export function leerDatos<T>(): Partial<T> | null {
  return leer<Partial<T> | null>(K_DATOS, null)
}

export function guardarDatos(datos: unknown): void {
  escribir(K_DATOS, datos)
}

// ── Cola de envíos ──────────────────────────────────────────────────────────

export function pendientes(): Pendiente[] {
  return leer<Pendiente[]>(K_COLA, [])
}

/** Reportes que la persona ve como pendientes (el sector es solo el soporte de su necesidad). */
export function contarReportes(): number {
  return pendientes().filter(p => p.tipo !== 'sector').length
}

/** Guarda un envío pendiente. Para un sector devuelve su id temporal (negativo). */
export function encolar(tipo: TipoPendiente, body: Record<string, any>): number | undefined {
  const cola = pendientes()
  const tempId = tipo === 'sector' ? -Date.now() : undefined
  cola.push({ id: Math.random().toString(36).slice(2, 10), tipo, body, tempId, creado: new Date().toISOString() })
  if (!escribir(K_COLA, cola)) throw new Error('No hay espacio en el teléfono para guardar el reporte sin conexión.')
  return tempId
}

export function quitar(id: string): void {
  const cola = pendientes().filter(p => p.id !== id)
  escribir(K_COLA, cola)
  if (!cola.length) escribir(K_IDS, {})
}

/** Recuerda el id real de un sector que se creó sin red. */
export function resolverId(tempId: number, real: number): void {
  escribir(K_IDS, { ...leer<Record<string, number>>(K_IDS, {}), [tempId]: real })
}

/** Id real para un id temporal (o el mismo id si no era temporal / aún no se conoce). */
export function idReal(id: number): number {
  return id < 0 ? leer<Record<string, number>>(K_IDS, {})[id] ?? id : id
}

/** Error de red (sin respuesta del servidor), no un rechazo del backend. */
export function esSinRed(e: unknown): boolean {
  const err = e as { status?: number; message?: string } | null
  return !!err && (err.status === 0 || err.message === 'Sin conexión')
}
