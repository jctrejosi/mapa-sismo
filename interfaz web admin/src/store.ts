import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import * as api from './api'
import { getAdminPass, imgUrl, setAdminPass, setAdminRol } from './api/client'
import { cityLabel } from './api'
import { subscribeEvents, type AppEvent } from './api/events'
import type {
  CentroAcopio, Evento, Mascota, Necesidad, Noticia, Ofrecimiento, PuntoApoyo,
  ReporteDano, Sector, Vivienda,
} from './api/types'

export type {
  Contacto, Sector, Necesidad, Ofrecimiento, Mascota, PuntoApoyo,
  CentroAcopio, Noticia, Vivienda, ReporteDano, Evento,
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
  return new Promise((resolve, reject) => {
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
  notificaciones: Notificacion[]
  toasts: Notificacion[]
}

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
  centros: [], puntosApoyo: [], eventos: [], noticias: [], viviendas: [], danos: [],
  notificaciones: loadNotificaciones(),
  toasts: [],
}
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
const getSnapshot = () => cache

const persistNotificaciones = () => {
  try { localStorage.setItem('cr_notificaciones', JSON.stringify(cache.notificaciones)) } catch { /* noop */ }
}

let currentCiudad = 'Manizales'

const mapItem = (x: any) => ({
  ...x,
  imagen: x.imagen ? imgUrl(x.imagen) : x.imagen ?? '',
  ciudad: x.ciudad === null || x.ciudad === undefined ? x.ciudad ?? null : cityLabel(x.ciudad),
})

/** Carga todos los listados (admin ve sectores cerrados y campos completos). */
async function refresh(ciudad: string): Promise<void> {
  const isAdmin = !!getAdminPass()
  const [sectores, necesidades, ofrecimientos, mascotas, centros, puntosApoyo, eventos, noticias, viviendas, danos] =
    await Promise.all([
      api.listSectores(ciudad, isAdmin),
      api.listNecesidades(ciudad),
      api.listOfrecimientos(ciudad),
      api.listMascotas(ciudad),
      api.listCentros(ciudad),
      api.listPuntosApoyo(ciudad),
      api.listEventos(ciudad),
      api.listNoticias(ciudad),
      api.listViviendas(ciudad),
      api.listDanos(ciudad, isAdmin),
    ])

  cache = {
    ...cache,
    sectores: sectores.map(mapItem),
    necesidades: necesidades.map(mapItem),
    ofrecimientos: ofrecimientos.map(mapItem),
    mascotas: mascotas.map(mapItem),
    centros: centros.map(mapItem),
    puntosApoyo: puntosApoyo.map(mapItem),
    eventos: eventos.map(mapItem),
    noticias: noticias.map(mapItem),
    viviendas: viviendas.map(mapItem),
    danos: danos.map(mapItem),
  }
  emit()
}

/** Ejecuta una mutación y refresca; muestra errores como alert. */
async function mutate(fn: () => Promise<unknown>, ciudad: string): Promise<any> {
  try {
    const res = await fn()
    await refresh(ciudad)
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

// ── Suscripción única al stream de eventos del backend ─────────────────────

const handleEvent = (e: AppEvent) => {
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
  // Actualiza los datos de todas las páginas en tiempo real
  refresh(currentCiudad).catch(() => { /* silencioso */ })
}

const unsubscribeEvents = subscribeEvents(handleEvent)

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
      const created = await api.createSector({
        ciudad: s.ciudad, nombre: s.nombre, barrio: s.barrio,
        lat: s.lat, lng: s.lng, descripcion: s.descripcion,
        nivel_afectacion: s.nivel_afectacion,
        contacto_nombre: contacto?.nombre, contacto_telefono: contacto?.telefono,
      })
      return mapItem(created)
    }, ciudad)

  const updateSector = (id: number, b: Partial<Sector>): Promise<Sector> =>
    mutate(() => api.updateSector(id, b as Record<string, unknown>), ciudad)

  const deleteSector = (id: number): Promise<unknown> =>
    mutate(() => api.deleteSector(id), ciudad)

  const addNecesidad = (n: Omit<Necesidad, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => (await api.createNecesidad({ ...n, imagen: await withImage(n.imagen) })).pin, ciudad)

  const updateNecesidad = (id: number, b: Partial<Necesidad> & { responsable?: { nombre: string; telefono: string } | null; pin?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.responsable !== undefined) {
        if (b.responsable) return api.setResponsable(id, b.responsable.nombre, b.responsable.telefono)
        return api.updateNecesidadAdmin(id, { responsable: null })
      }
      if (getAdminPass()) return api.updateNecesidadAdmin(id, b as Record<string, unknown>)
      return api.updateNecesidad(id, b as Record<string, unknown>)
    }, ciudad)

  const descartarDuplicado = (tabla: 'necesidades' | 'reportes_danos', id: number): Promise<unknown> =>
    mutate(() => api.descartarDuplicado(tabla, id), ciudad)

  const deleteNecesidad = (id: number): Promise<unknown> =>
    mutate(() => api.deleteNecesidad(id), ciudad)

  const addOfrecimiento = (o: Omit<Ofrecimiento, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => (await api.createOfrecimiento({ ...o, imagen: await withImage(o.imagen) })).pin, ciudad)

  const updateOfrecimiento = (id: number, b: Partial<Ofrecimiento> & { pin?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.reservado_por !== undefined) {
        if (b.reservado_por) return api.reservarOfrecimiento(id, b.reservado_por.nombre, b.reservado_por.telefono)
        return api.liberarReserva(id)
      }
      return api.updateOfrecimientoAdmin(id, b as Record<string, unknown>)
    }, ciudad)

  const deleteOfrecimiento = (id: number): Promise<unknown> =>
    mutate(() => api.deleteOfrecimiento(id), ciudad)

  const addMascota = (m: Omit<Mascota, 'id' | 'pin'>): Promise<string> =>
    mutate(async () => (await api.createMascota({ ...m, imagen: await withImage(m.imagen) })).pin, ciudad)

  const updateMascota = (id: number, b: Partial<Mascota> & { pin?: string }): Promise<unknown> =>
    mutate(async () => {
      if (b.avistado_por !== undefined) {
        if (b.avistado_por) return api.avistarMascota(id, b.avistado_por.nombre, b.avistado_por.telefono)
        return api.updateMascotaAdmin(id, { avistado_por: null } as unknown as Record<string, unknown>)
      }
      return api.updateMascotaAdmin(id, b as Record<string, unknown>)
    }, ciudad)

  const deleteMascota = (id: number): Promise<unknown> =>
    mutate(() => api.deleteMascota(id), ciudad)

  const addCentro = (c: Omit<CentroAcopio, 'id'>): Promise<unknown> =>
    mutate(async () => api.createCentro({ ...c, imagen: await withImage(c.imagen) }), ciudad)

  const updateCentro = (id: number, b: Partial<CentroAcopio>): Promise<unknown> =>
    mutate(() => api.updateCentro(id, b as Record<string, unknown>), ciudad)

  const deleteCentro = (id: number): Promise<unknown> =>
    mutate(() => api.deleteCentro(id), ciudad)

  const addPuntoApoyo = (p: Omit<PuntoApoyo, 'id' | 'pin'>): Promise<unknown> =>
    mutate(async () => api.createPuntoApoyo({ ...p, imagen: await withImage(p.imagen) }), ciudad)

  const updatePuntoApoyo = (id: number, b: Partial<PuntoApoyo>): Promise<unknown> =>
    mutate(async () => api.updatePuntoApoyo(id, {
      ...b,
      // Solo envía la imagen si viene en el body (un cambio de tipo no debe borrarla)
      ...(b.imagen !== undefined ? { imagen: await withImage(b.imagen) } : {}),
    }), ciudad)

  const deletePuntoApoyo = (id: number): Promise<unknown> =>
    mutate(() => api.deletePuntoApoyo(id), ciudad)

  const addEvento = (e: Partial<Evento> & { punto_apoyo_id: number }): Promise<string> =>
    mutate(async () => (await api.createEvento({ ...e })).pin, ciudad)

  /** Edición con la llave de admin (x-admin-password). */
  const updateEvento = (id: number, b: Partial<Evento>): Promise<unknown> =>
    mutate(() => api.updateEventoAdmin(id, b as Record<string, unknown>), ciudad)

  const deleteEvento = (id: number): Promise<unknown> =>
    mutate(() => api.deleteEvento(id), ciudad)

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

  const addDano = (d: Omit<ReporteDano, 'id' | 'radicado'>): Promise<string> =>
    mutate(async () => (await api.createDano({ ...d, imagen: await withImage(d.imagen) })).radicado, ciudad)

  const updateDano = (id: number, b: Partial<ReporteDano>): Promise<unknown> =>
    mutate(() => api.updateDanoAdmin(id, b as Record<string, unknown>), ciudad)

  const deleteDano = (id: number): Promise<unknown> =>
    mutate(() => api.deleteDano(id), ciudad)

  const setSectores = useCallback((list: Sector[]) => {
    cache = { ...cache, sectores: list }
    emit()
  }, [])

  const loginAdmin = useCallback(async (password: string): Promise<boolean> => {
    const res = await api.verifyAdmin(password)
    if (!res.ok) return false
    setAdminPass(password)
    // Rol de la sesión: 'owner' (contraseña OWNER_PASSWORD) o 'admin'.
    setAdminRol(res.rol === 'owner' ? 'owner' : 'admin')
    // Si un listado falla al refrescar, igual se entra al panel y los datos
    // se recargan con el SSE / al navegar.
    try { await refresh(ciudad) } catch { /* silencioso */ }
    return true
  }, [ciudad])

  const logoutAdmin = useCallback(async () => {
    setAdminPass(null)
    setAdminRol(null)
    await refresh(ciudad)
  }, [ciudad])

  return {
    ciudad, setCiudad,
    ...data,
    setSectores,
    addSector, updateSector, deleteSector,
    addNecesidad, updateNecesidad, deleteNecesidad, descartarDuplicado,
    addOfrecimiento, updateOfrecimiento, deleteOfrecimiento,
    addMascota, updateMascota, deleteMascota,
    addCentro, updateCentro, deleteCentro,
    addPuntoApoyo, updatePuntoApoyo, deletePuntoApoyo,
    addEvento, updateEvento, deleteEvento,
    addNoticia, updateNoticia, deleteNoticia,
    addVivienda, updateVivienda, deleteVivienda,
    addDano, updateDano, deleteDano,
    getSectorEstado,
    loginAdmin, logoutAdmin,
    dismissToast, markAllRead,
  }
}

export type Store = ReturnType<typeof useStore>
