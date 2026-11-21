import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import * as api from './api'
import { getAdminPass, getVisitorId, imgUrl, setAdminPass } from './api/client'
import { cityLabel, CITIES as API_CITIES } from './api'
import { subscribeEvents, type AppEvent } from './api/events'
import { conMarcas, marcasDelArchivo } from './marcasIa'
import * as offline from './offline'
import { alertarReporteOffline } from './services/offlineAlert'
import { showSystemNotification } from './services/systemNotifications'
import type {
  CentroAcopio, Evento, Mascota, Necesidad, Noticia, Ofrecimiento, PuntoApoyo,
  ReporteDano, Sector, Vivienda, ZonaCo2,
} from './api/types'

export type {
  Contacto, Sector, Necesidad, Ofrecimiento, Mascota, PuntoApoyo,
  CentroAcopio, Noticia, Vivienda, ReporteDano, Evento, ZonaCo2,
} from './api/types'

// ── Helpers de formato / imágenes ───────────────────────────────────────────

export const genId = () => Math.random().toString(36).slice(2, 10)

export function fmtFecha(iso: string) {
  const d = new Date(iso)
  const meses = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']
  return `${d.getDate()} ${meses[d.getMonth()]}`
}
export function fmtFechaLarga(iso: string) {
  const d = new Date(iso)
  const meses = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']
  return `${d.getDate()} de ${meses[d.getMonth()]} de ${d.getFullYear()}`
}

export async function compressImage(file: File): Promise<string> {
  // Marcas de IA del archivo original: el canvas las borra (ver marcasIa.ts).
  const marcas = await marcasDelArchivo(file).catch(() => [] as string[])
  const comprimida = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const maxW = 1000
        const scale = img.width > maxW ? maxW / img.width : 1
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.72))
      }
      img.onerror = reject
      img.src = e.target!.result as string
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  return conMarcas(comprimida, marcas)
}

// ── Notificaciones en tiempo real (SSE) ─────────────────────────────────────

export interface Notificacion {
  id: string
  type: string
  mensaje: string
  ciudad: string | null   // etiqueta ('Manizales') o null (todas las ciudades)
  at: string
  leida: boolean
}

const MAX_NOTIFS = 60
const MAX_TOASTS = 4

// ── Estado global (datos vienen de la API) ─────────────────────────────────

interface Data {
  sectores: Sector[]
  necesidades: Necesidad[]
  ofrecimientos: Ofrecimiento[]
  mascotas: Mascota[]
  centros: CentroAcopio[]
  puntosApoyo: PuntoApoyo[]
  eventos: Evento[]
  noticias: Noticia[]
  viviendas: Vivienda[]
  danos: ReporteDano[]
  zonasCo2: ZonaCo2[]
  notificaciones: Notificacion[]
  toasts: Notificacion[]
  /** El último intento de hablar con el servidor falló por falta de red. */
  sinConexion: boolean
  /** Reportes guardados en el teléfono esperando red. */
  pendientes: number
}

/** Listados que se guardan para verlos sin conexión. */
const LISTADOS = ['sectores', 'necesidades', 'ofrecimientos', 'mascotas', 'centros', 'puntosApoyo', 'eventos', 'noticias', 'viviendas', 'danos', 'zonasCo2'] as const

function loadNotificaciones(): Notificacion[] {
  try {
    const raw = localStorage.getItem('cr_notificaciones')
    return raw ? (JSON.parse(raw) as Notificacion[]) : []
  } catch {
    return []
  }
}

let cache: Data = {
  sectores: [], necesidades: [], ofrecimientos: [], mascotas: [],
  centros: [], puntosApoyo: [], eventos: [], noticias: [], viviendas: [], danos: [], zonasCo2: [],
  ...offline.leerDatos<Data>(),
  notificaciones: loadNotificaciones(),
  toasts: [],
  sinConexion: typeof navigator !== 'undefined' && navigator.onLine === false,
  pendientes: offline.contarReportes(),
}
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
const getSnapshot = () => cache

const persistNotificaciones = () => {
  try { localStorage.setItem('cr_notificaciones', JSON.stringify(cache.notificaciones)) } catch { /* noop */ }
}

const CIUDAD_LABELS = API_CITIES.map(c => c.label)

const uniqById = <T extends { id: number }>(rows: T[]): T[] => {
  const seen = new Set<number>()
  return rows.filter(r => !seen.has(r.id) && seen.add(r.id))
}

// Registra la visita en la API (IP, user-agent, referrer, path) una vez por carga.
// No bloquea nada: es fire-and-forget y el backend guarda lo que esté disponible.
// El lugar de la visita lo resuelve el backend geolocalizando la IP (no se envía
// la ciudad elegida en el header, que es solo un filtro de la interfaz).
try {
  api.recordVisita({
    visitor_id: getVisitorId(),
    path: window.location.pathname,
    lang: navigator.language,
  }).catch(() => { /* silencioso */ })
} catch { /* noop */ }

let currentCiudad = 'Manizales'

const mapItem = (x: any) => ({
  ...x,
  imagen: x.imagen ? imgUrl(x.imagen) : x.imagen ?? '',
  ciudad: x.ciudad === null || x.ciudad === undefined ? x.ciudad ?? null : cityLabel(x.ciudad),
})

/** Carga todos los listados (admin ve sectores cerrados y campos completos). */
async function refresh(ciudad: string): Promise<void> {
  const isAdmin = !!getAdminPass()
  // El mapa y el panel de reportes siempre muestran los registros de TODAS las
  // ciudades; el selector del header solo cambia el foco del mapa. Por eso los
  // listados siempre se cargan completos, sin filtrar por la ciudad elegida.
  const targets = CIUDAD_LABELS
  const load = <T>(fn: (c: string) => Promise<T[]>) =>
    Promise.all(targets.map(fn)).then(rows => rows.flat())

  const [sectores, necesidades, ofrecimientos, mascotas, centros, puntosApoyo, eventos, noticias, viviendas, danos, zonasCo2] =
    await Promise.all([
      load(c => api.listSectores(c, isAdmin)),
      load(api.listNecesidades),
      load(api.listOfrecimientos),
      load(api.listMascotas),
      load(api.listCentros),
      load(api.listPuntosApoyo),
      load(api.listEventos),
      load(api.listNoticias),
      load(api.listViviendas),
      load(c => api.listDanos(c, isAdmin)),
      load(api.listZonasCo2Safe),
    ]).catch((e) => {
      // Sin red se sigue mostrando la última copia guardada.
      if (offline.esSinRed(e) && !cache.sinConexion) { cache = { ...cache, sinConexion: true }; emit() }
      throw e
    })

  cache = {
    ...cache,
    sectores: sectores.map(mapItem),
    necesidades: necesidades.map(mapItem),
    ofrecimientos: ofrecimientos.map(mapItem),
    mascotas: mascotas.map(mapItem),
    centros: centros.map(mapItem),
    puntosApoyo: puntosApoyo.map(mapItem),
    eventos: eventos.map(mapItem),
    noticias: uniqById(noticias).map(mapItem),
    viviendas: viviendas.map(mapItem),
    danos: danos.map(mapItem),
    zonasCo2: zonasCo2.map(mapItem),
    sinConexion: false,
  }
  // La copia sin conexión es solo la vista pública (la de admin trae datos personales).
  if (!isAdmin) offline.guardarDatos(Object.fromEntries(LISTADOS.map(k => [k, cache[k]])))
  emit()
  if (offline.pendientes().length) enviarPendientes().catch(() => { /* reintenta luego */ })
}

/** Ejecuta una mutación y refresca; muestra errores como alert. */
async function mutate(fn: () => Promise<unknown>, ciudad: string): Promise<any> {
  try {
    const res = await fn()
    // Si la mutación quedó en la cola (sin red), el refresco también fallará: no es un error.
    await refresh(ciudad).catch(() => { /* se ve la última copia */ })
    return res
  } catch (e) {
    alert(e instanceof Error ? e.message : String(e))
    return undefined
  }
}

/** Sube la imagen a Cloudinary (si viene en base64) y devuelve la URL. */
async function withImage(img: string | null | undefined): Promise<string | null> {
  if (typeof img === 'string' && img.startsWith('data:')) {
    const { path } = await api.uploadImage(img)
    return path
  }
  return img ?? null
}

// ── Envíos sin conexión ─────────────────────────────────────────────────────

function avisar(mensaje: string) {
  const notif: Notificacion = { id: genId(), type: 'offline', mensaje, ciudad: null, at: new Date().toISOString(), leida: false }
  cache = {
    ...cache,
    notificaciones: [notif, ...cache.notificaciones].slice(0, MAX_NOTIFS),
    toasts: [...cache.toasts, notif].slice(-MAX_TOASTS),
  }
  persistNotificaciones()
}

const contarPendientes = () => { cache = { ...cache, pendientes: offline.contarReportes() }; emit() }

/** Guarda el reporte en el teléfono si el error fue falta de red; si no, relanza. */
function encolarSiSinRed(e: unknown, tipo: offline.TipoPendiente, body: Record<string, any>): number | undefined {
  if (!offline.esSinRed(e)) throw e
  const tempId = offline.encolar(tipo, body)
  cache = { ...cache, sinConexion: true }
  contarPendientes()

  // Un reporte sin conexión no se queda callado: activa el protocolo de alerta
  // (BLE + nodo) para que los dispositivos cercanos lo reciban.
  alertarReporteOffline(tipo, body, tempId)
  avisar('Reporte guardado sin conexión. Alerta activa para dispositivos cercanos.')

  return tempId
}

let enviando = false

/** Reenvía en orden los reportes guardados. Se detiene en el primero que vuelva a fallar por red. */
async function enviarPendientes(): Promise<void> {
  if (enviando) return
  enviando = true
  try {
    // Un solo envío a la vez aunque haya varias pestañas abiertas (comparten la cola):
    // sin el candado, dos pestañas mandaban el mismo reporte dos veces.
    const locks = (navigator as any).locks
    await (locks ? locks.request('cr_pendientes', enviarCola) : enviarCola())
  } finally {
    enviando = false
    contarPendientes()
  }
}

async function enviarCola(): Promise<void> {
  let enviados = 0
  try {
    for (const p of offline.pendientes()) {
      // Otra pestaña pudo enviarlo mientras esta esperaba el candado.
      if (!offline.pendientes().some(x => x.id === p.id)) continue
      try {
        const b = p.body as any // el mismo cuerpo que se intentó enviar al encolarlo
        if (p.tipo === 'sector') {
          const s = await api.createSector(b)
          offline.resolverId(p.tempId!, s.id)
        } else if (p.tipo === 'necesidad') {
          const { pin } = await api.createNecesidad({ ...b, sector_id: offline.idReal(b.sector_id), imagen: await withImage(b.imagen) })
          avisar(`Se envió tu solicitud guardada sin conexión. Tu código de edición: ${pin}`)
        } else {
          const { radicado } = await api.createDano({ ...b, imagen: await withImage(b.imagen) })
          avisar(`Se envió tu reporte de daños guardado sin conexión. Radicado: ${radicado}`)
        }
        offline.quitar(p.id)
        enviados++
      } catch (e) {
        if (offline.esSinRed(e)) break
        // El servidor lo rechazó: reintentar no lo arregla, así que se descarta avisando.
        offline.quitar(p.id)
        avisar(`No se pudo enviar un reporte guardado: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  } finally {
    contarPendientes()
  }
  if (enviados) refresh(currentCiudad).catch(() => { /* silencioso */ })
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { enviarPendientes().catch(() => {}) })
  window.addEventListener('offline', () => { cache = { ...cache, sinConexion: true }; emit() })
  // shortcut: reintento fijo cada 30 s (sin espera creciente); basta para pocos reportes.
  setInterval(() => { if (offline.pendientes().length) enviarPendientes().catch(() => {}) }, 30_000)
}

// ── Suscripción única al stream de eventos del backend ─────────────────────

let lastCo2SseAt = 0
const prevCo2Nivel = new Map<string, string>()

const handleEvent = (e: AppEvent) => {
  if (e.type === 'co2_alerta') {
    lastCo2SseAt = Date.now()
  }
  const notif: Notificacion = {
    id: genId(),
    type: e.type,
    mensaje: e.mensaje,
    ciudad: e.ciudad ? cityLabel(e.ciudad) : null,
    at: e.at,
    leida: false,
  }
  cache = {
    ...cache,
    notificaciones: [notif, ...cache.notificaciones].slice(0, MAX_NOTIFS),
    toasts: [...cache.toasts, notif].slice(-MAX_TOASTS),
  }
  persistNotificaciones()
  emit()
  // Además de la ventanita dentro de la app, aparece en la bandeja del sistema.
  void showSystemNotification(notif)
  // Actualiza los datos de todas las páginas en tiempo real
  refresh(currentCiudad).catch(() => { /* silencioso */ })
}

const unsubscribeEvents = subscribeEvents(handleEvent)

// Ciclo automático en segundo plano (cada 35 s) para mantener la telemetría
// ionosférica de CO₂ actualizada incluso si una lectura no llegó vía SSE.
async function refreshCo2Background(): Promise<void> {
  try {
    const zonas = (await Promise.all(CIUDAD_LABELS.map(api.listZonasCo2Safe))).flat().map(mapItem) as ZonaCo2[]
    let nuevaAlerta: Notificacion | null = null
    const sseReciente = Date.now() - lastCo2SseAt < 55_000

    for (const z of zonas) {
      if (z.zona !== 'zona_1' || !z.ultima_lectura) continue
      const prev = prevCo2Nivel.get(z.codigo)
      const curr = z.ultima_lectura.nivel
      prevCo2Nivel.set(z.codigo, curr)

      if (curr === 'alta' && prev !== undefined && prev !== 'alta' && !sseReciente && !nuevaAlerta) {
        nuevaAlerta = {
          id: genId(),
          type: 'co2_alerta',
          mensaje: `Alerta CO₂ (${z.ultima_lectura.asimetria_pct.toFixed(1)}% > 10%): ${z.nombre}`,
          ciudad: z.ciudad,
          at: z.ultima_lectura.created_at,
          leida: false,
        }
      }
    }

    cache = {
      ...cache,
      zonasCo2: zonas,
      ...(nuevaAlerta
        ? {
            notificaciones: [nuevaAlerta, ...cache.notificaciones].slice(0, MAX_NOTIFS),
            toasts: [...cache.toasts, nuevaAlerta].slice(-MAX_TOASTS),
          }
        : {}),
    }
    if (nuevaAlerta) {
      persistNotificaciones()
      void showSystemNotification(nuevaAlerta)
    }
    emit()
  } catch {
    /* silencioso */
  }
}

if (typeof window !== 'undefined') {
  refreshCo2Background().catch(() => { /* silencioso */ })
  setInterval(() => {
    refreshCo2Background().catch(() => { /* silencioso */ })
  }, 35_000)
}

// ── Hook ────────────────────────────────────────────────────────────────────

export function useStore() {
  const data = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [ciudad, setCiudadState] = useState<string>(() => {
    try { return localStorage.getItem('cr_ciudad') ?? 'Manizales' } catch { return 'Manizales' }
  })

  const setCiudad = useCallback((c: string) => {
    setCiudadState(c)
    currentCiudad = c
    try { localStorage.setItem('cr_ciudad', c) } catch { /* noop */ }
  }, [])

  useEffect(() => {
    currentCiudad = ciudad
    refresh(ciudad).catch((e) => console.error('Error cargando datos:', e))
  }, [ciudad])

  useEffect(() => () => unsubscribeEvents(), [])

  // Estado agregado de un sector según sus necesidades
  const getSectorEstado = (sectorId: number): 'requiere' | 'en_proceso' | 'atendido' | 'sin_reportes' => {
    const ns = data.necesidades.filter(n => n.sector_id === sectorId)
    if (!ns.length) return 'sin_reportes'
    const pendientes = ns.filter(n => n.estado === 'requiere' && !n.responsable)
    const enProceso = ns.filter(n => n.estado === 'requiere' && n.responsable)
    if (pendientes.length > 0) return 'requiere'
    if (enProceso.length > 0) return 'en_proceso'
    return 'atendido'
  }

  const dismissToast = useCallback((id: string) => {
    cache = { ...cache, toasts: cache.toasts.filter(t => t.id !== id) }
    emit()
  }, [])

  const markAllRead = useCallback(() => {
    if (!cache.notificaciones.some(n => !n.leida)) return
    cache = { ...cache, notificaciones: cache.notificaciones.map(n => ({ ...n, leida: true })) }
    persistNotificaciones()
    emit()
  }, [])

  // ── CRUD (todo contra la API) ────────────────────────────────────────────

  const addSector = (s: Omit<Sector, 'id'>): Promise<Sector> =>
    mutate(async () => {
      const contacto = s.contactos[0]
      const body = {
        ciudad: s.ciudad, nombre: s.nombre, barrio: s.barrio,
        lat: s.lat, lng: s.lng, descripcion: s.descripcion,
        nivel_afectacion: s.nivel_afectacion,
        contacto_nombre: contacto?.nombre, contacto_telefono: contacto?.telefono,
      }
      try {
        return mapItem(await api.createSector(body))
      } catch (e) {
        return { ...s, id: encolarSiSinRed(e, 'sector', body)! }
      }
    }, ciudad)

  const updateSector = (id: number, b: Partial<Sector>): Promise<Sector> =>
    mutate(() => api.updateSector(id, b as Record<string, unknown>), ciudad)

  const deleteSector = (id: number): Promise<unknown> =>
    mutate(() => api.deleteSector(id), ciudad)

  const addNecesidad = (n: Omit<Necesidad, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => {
      try {
        // Un sector creado sin red aún no existe en el servidor: la necesidad espera en la cola.
        if (n.sector_id < 0) throw Object.assign(new Error('Sin conexión'), { status: 0 })
        return (await api.createNecesidad({ ...n, imagen: await withImage(n.imagen) })).pin
      } catch (e) {
        encolarSiSinRed(e, 'necesidad', n)
        return offline.PENDIENTE
      }
    }, ciudad)

  const updateNecesidad = (id: number, b: Partial<Necesidad> & { responsable?: { nombre: string; telefono: string } | null; pin?: string; direccion_sector?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.responsable !== undefined) {
        if (b.responsable) return api.setResponsable(id, b.responsable.nombre, b.responsable.telefono)
        return api.updateNecesidadAdmin(id, { responsable: null })
      }
      if (getAdminPass()) return api.updateNecesidadAdmin(id, b as Record<string, unknown>)
      return api.updateNecesidad(id, b as Record<string, unknown>)
    }, ciudad)

  /** "Yo puedo ayudar": solo teléfono + WhatsApp con los datos de quien necesita. */
  const ayudarNecesidad = (id: number, telefono: string): Promise<{ ok: boolean; whatsapp: boolean } | undefined> =>
    mutate(() => api.ayudarNecesidad(id, telefono), ciudad)

  const deleteNecesidad = (id: number): Promise<unknown> =>
    mutate(() => api.deleteNecesidad(id), ciudad)

  /** Borrado público con el PIN del usuario. */
  const eliminarNecesidad = (id: number, pin: string): Promise<unknown> =>
    mutate(() => api.eliminarNecesidad(id, pin), ciudad)

  const addOfrecimiento = (o: Omit<Ofrecimiento, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => (await api.createOfrecimiento({ ...o, imagen: await withImage(o.imagen) })).pin, ciudad)

  const updateOfrecimiento = (id: number, b: Partial<Ofrecimiento> & { pin?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.reservado_por !== undefined) {
        if (b.reservado_por) return api.reservarOfrecimiento(id, b.reservado_por.nombre, b.reservado_por.telefono)
        return api.liberarReserva(id)
      }
      return api.updateOfrecimiento(id, b as Record<string, unknown>)
    }, ciudad)

  const deleteOfrecimiento = (id: number): Promise<unknown> =>
    mutate(() => api.deleteOfrecimiento(id), ciudad)

  /** Borrado público con el PIN del usuario. */
  const eliminarOfrecimiento = (id: number, pin: string): Promise<unknown> =>
    mutate(() => api.eliminarOfrecimiento(id, pin), ciudad)

  const addMascota = (m: Omit<Mascota, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => (await api.createMascota({ ...m, imagen: await withImage(m.imagen) })).pin, ciudad)

  const updateMascota = (id: number, b: Partial<Mascota> & { pin?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.avistado_por !== undefined) {
        if (b.avistado_por) return api.avistarMascota(id, b.avistado_por.nombre, b.avistado_por.telefono)
        return api.updateMascota(id, { avistado_por: null } as unknown as Record<string, unknown>)
      }
      return api.updateMascota(id, b as Record<string, unknown>)
    }, ciudad)

  const deleteMascota = (id: number): Promise<unknown> =>
    mutate(() => api.deleteMascota(id), ciudad)

  /** Borrado público con el PIN del usuario. */
  const eliminarMascota = (id: number, pin: string): Promise<unknown> =>
    mutate(() => api.eliminarMascota(id, pin), ciudad)

  const addCentro = (c: Omit<CentroAcopio, 'id'>): Promise<unknown> =>
    mutate(async () => api.createCentro({ ...c, imagen: await withImage(c.imagen) }), ciudad)

  const updateCentro = (id: number, b: Partial<CentroAcopio>): Promise<unknown> =>
    mutate(() => api.updateCentro(id, b as Record<string, unknown>), ciudad)

  const deleteCentro = (id: number): Promise<unknown> =>
    mutate(() => api.deleteCentro(id), ciudad)

  const addPuntoApoyo = (p: Omit<PuntoApoyo, 'id'>): Promise<string> =>
    mutate(async () => (await api.createPuntoApoyo({ ...p, imagen: await withImage(p.imagen) })).pin, ciudad)

  const updatePuntoApoyo = (id: number, b: Partial<PuntoApoyo> & { pin?: string }): Promise<unknown> =>
    mutate(async () => api.updatePuntoApoyo(id, { ...b, imagen: await withImage(b.imagen) }), ciudad)

  const deletePuntoApoyo = (id: number): Promise<unknown> =>
    mutate(() => api.deletePuntoApoyo(id), ciudad)

  /** Borrado público con el PIN que se le dio al usuario al publicar. */
  const eliminarPuntoApoyo = (id: number, pin: string): Promise<unknown> =>
    mutate(() => api.eliminarPuntoApoyo(id, pin), ciudad)

  const addEvento = (e: Partial<Evento> & { punto_pin: string }): Promise<string> =>
    mutate(async () => (await api.createEvento({ ...e })).pin, ciudad)

  const updateEvento = (id: number, b: Partial<Evento> & { pin?: string }): Promise<unknown> =>
    mutate(() => api.updateEvento(id, b as Record<string, unknown>), ciudad)

  const deleteEvento = (id: number): Promise<unknown> =>
    mutate(() => api.deleteEvento(id), ciudad)

  /** Borrado público con el PIN que se le dio al usuario al publicar. */
  const eliminarEvento = (id: number, pin: string): Promise<unknown> =>
    mutate(() => api.eliminarEvento(id, pin), ciudad)

  /** "Yo te ayudo": registra al voluntario y el backend actualiza el estado del reporte. */
  const registrarVoluntario = (b: { tabla: string; registro_id: number; nombre: string; telefono: string; tipo?: 'persona' | 'punto'; punto_pin?: string; mensaje?: string }): Promise<unknown> =>
    mutate(() => api.registrarVoluntario(b), ciudad)

  const addNoticia = (n: Omit<Noticia, 'id'>): Promise<unknown> =>
    mutate(async () => api.createNoticia({ ...n, imagen: await withImage(n.imagen) }), ciudad)

  const updateNoticia = (id: number, b: Partial<Noticia>): Promise<unknown> =>
    mutate(() => api.updateNoticia(id, b as Record<string, unknown>), ciudad)

  const deleteNoticia = (id: number): Promise<unknown> =>
    mutate(() => api.deleteNoticia(id), ciudad)

  const addVivienda = (v: Omit<Vivienda, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => (await api.createVivienda({ ...v, imagen: await withImage(v.imagen) })).pin, ciudad)

  const updateVivienda = (id: number, b: Partial<Vivienda> & { pin?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.interesado !== undefined) {
        if (b.interesado) return api.marcarInteresado(id, b.interesado.nombre, b.interesado.telefono)
        return api.updateVivienda(id, { interesado: null } as unknown as Record<string, unknown>)
      }
      return api.updateVivienda(id, b as Record<string, unknown>)
    }, ciudad)

  const deleteVivienda = (id: number): Promise<unknown> =>
    mutate(() => api.deleteVivienda(id), ciudad)

  /** Borrado público con el PIN del usuario. */
  const eliminarVivienda = (id: number, pin: string): Promise<unknown> =>
    mutate(() => api.eliminarVivienda(id, pin), ciudad)

  const addDano = (d: Omit<ReporteDano, 'id' | 'radicado'>): Promise<string> =>
    mutate(async () => {
      try {
        return (await api.createDano({ ...d, imagen: await withImage(d.imagen) })).radicado
      } catch (e) {
        encolarSiSinRed(e, 'dano', d)
        return offline.PENDIENTE
      }
    }, ciudad)

  const updateDano = (id: number, b: Partial<ReporteDano>): Promise<unknown> =>
    mutate(() => api.updateDanoAdmin(id, b as Record<string, unknown>), ciudad)

  /** Edición pública de un reporte de daños con el número de radicado. */
  const editarDano = (id: number, b: Record<string, unknown>): Promise<unknown> =>
    mutate(() => api.editarDano(id, b), ciudad)

  const deleteDano = (id: number): Promise<unknown> =>
    mutate(() => api.deleteDano(id), ciudad)

  /** Borrado público de un reporte de daños con el número de radicado. */
  const eliminarDano = (id: number, radicado: string): Promise<unknown> =>
    mutate(() => api.eliminarDano(id, radicado), ciudad)

  const setSectores = useCallback((list: Sector[]) => {
    cache = { ...cache, sectores: list }
    emit()
  }, [])

  const loginAdmin = useCallback(async (password: string): Promise<boolean> => {
    const { ok } = await api.verifyAdmin(password)
    if (!ok) return false
    setAdminPass(password)
    await refresh(ciudad)
    return true
  }, [ciudad])

  const logoutAdmin = useCallback(async () => {
    setAdminPass(null)
    await refresh(ciudad)
  }, [ciudad])

  return {
    ciudad, setCiudad,
    ...data,
    setSectores,
    addSector, updateSector, deleteSector,
    addNecesidad, updateNecesidad, deleteNecesidad, eliminarNecesidad, ayudarNecesidad,
    addOfrecimiento, updateOfrecimiento, deleteOfrecimiento, eliminarOfrecimiento,
    addMascota, updateMascota, deleteMascota, eliminarMascota,
    addCentro, updateCentro, deleteCentro,
    addPuntoApoyo, updatePuntoApoyo, deletePuntoApoyo, eliminarPuntoApoyo,
    addEvento, updateEvento, deleteEvento, eliminarEvento,
    registrarVoluntario,
    addNoticia, updateNoticia, deleteNoticia,
    addVivienda, updateVivienda, deleteVivienda, eliminarVivienda,
    addDano, updateDano, editarDano, deleteDano, eliminarDano,
    getSectorEstado,
    loginAdmin, logoutAdmin,
    dismissToast, markAllRead,
  }
}

export type Store = ReturnType<typeof useStore>
