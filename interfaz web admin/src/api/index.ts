/**
 * Funciones por recurso contra la API del backend.
 * La UI trabaja con nombres de ciudad ('Manizales'); aquí se convierten
 * a los ids que espera la API ('manizales').
 */
import { request } from './client'
import type {
  CentroAcopio, Evento, Mascota, Necesidad, Noticia, Ofrecimiento, PuntoApoyo,
  ReporteDano, Sector, Vivienda,
} from './types'

// ── Ciudades ────────────────────────────────────────────────────────────────

export const CITIES: { id: string; label: string }[] = [
  { id: 'manizales', label: 'Manizales' },
  { id: 'riosucio', label: 'Riosucio' },
  { id: 'pereira', label: 'Pereira' },
  { id: 'cali', label: 'Cali' },
  { id: 'quibdo', label: 'Quibdó' },
  { id: 'norte_valle', label: 'Norte del Valle' },
  { id: 'armenia', label: 'Armenia' },
]

const BY_LABEL = new Map(CITIES.map(c => [c.label, c.id]))
const BY_ID = new Map(CITIES.map(c => [c.id, c.label]))

export const cityId = (label: string): string => BY_LABEL.get(label) ?? 'manizales'
export const cityLabel = (id: string): string => BY_ID.get(id) ?? id

// ── Auth ────────────────────────────────────────────────────────────────────

export const verifyAdmin = (admin_password: string): Promise<{ ok: boolean; rol?: 'owner' | 'admin' | null }> =>
  request('/auth/verify', { method: 'POST', body: { admin_password } })

// ── Ajustes administrables (API key de DeepSeek) ────────────────────────────

export interface IaConfig {
  configurada: boolean
  origen: 'db' | 'env' | 'ninguna'
  preview: string
  actualizado_en: string | null
}

/** Estado de la API key de IA (nunca devuelve la clave completa). */
export const getIaConfig = (): Promise<IaConfig> =>
  request('/admin/ajustes/ia')

/** Guarda en la base de datos la API key administrada desde el panel. */
export const saveIaKey = (api_key: string): Promise<IaConfig> =>
  request('/admin/ajustes/ia', { method: 'PUT', body: { api_key } })

/** Borra la clave del panel; bot e IA vuelven a la de su .env. */
export const clearIaKey = (): Promise<IaConfig> =>
  request('/admin/ajustes/ia', { method: 'DELETE' })

// ── Sectores / contactos ────────────────────────────────────────────────────

export const listSectores = (ciudadLabel: string, admin = false): Promise<Sector[]> =>
  request(`/sectores${admin ? '/admin' : ''}?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createSector = (b: {
  ciudad: string; nombre: string; barrio: string; lat: number; lng: number
  descripcion: string; nivel_afectacion: string
  contacto_nombre?: string; contacto_telefono?: string
}): Promise<Sector> =>
  request('/sectores', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad) } })

export const updateSector = (id: number, b: Record<string, unknown>): Promise<Sector> =>
  request(`/sectores/${id}`, { method: 'PATCH', body: b })

export const setSectorEstado = (id: number, estado: 'activo' | 'cerrado'): Promise<Sector> =>
  request(`/sectores/${id}/estado`, { method: 'PATCH', body: { estado } })

export const deleteSector = (id: number): Promise<{ ok: boolean }> =>
  request(`/sectores/${id}`, { method: 'DELETE' })

// ── Necesidades ─────────────────────────────────────────────────────────────

export const listNecesidades = (ciudadLabel: string): Promise<Necesidad[]> =>
  request(`/necesidades?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createNecesidad = (b: Partial<Necesidad> & { sector_id: number; tipo: string }): Promise<Necesidad & { pin: string }> =>
  request('/necesidades', { method: 'POST', body: b })

export const updateNecesidad = (id: number, b: Record<string, unknown>): Promise<Necesidad> =>
  request(`/necesidades/${id}`, { method: 'PATCH', body: b })

export const updateNecesidadAdmin = (id: number, b: Record<string, unknown>): Promise<Necesidad> =>
  request(`/necesidades/${id}/admin`, { method: 'PATCH', body: b })

export const setNecesidadEstado = (id: number, estado: 'requiere' | 'atendida'): Promise<Necesidad> =>
  request(`/necesidades/${id}/estado`, { method: 'PATCH', body: { estado } })

export const setResponsable = (id: number, nombre: string, telefono: string): Promise<Necesidad> =>
  request(`/necesidades/${id}/responsable`, { method: 'POST', body: { nombre, telefono } })

/** Cifras de impacto calculadas en vivo por el backend (GET /api/metricas). */
export interface Metricas {
  generado_en: string
  reportes: { necesidades: number; danos: number; ultimas_24h: number }
  duplicados: { marcados: number; descartados_por_operador: number; porcentaje_marcados: number }
  fotos: { analizadas: number; verificadas: number; sospechosas: number; sin_verificar: number; repetidas: number; generadas_ia: number }
  atencion: {
    necesidades_atendidas: number; porcentaje_atendidas: number
    mediana_horas_hasta_atencion: { valor: number | null; muestras: number }
    mediana_horas_hasta_voluntario: { valor: number | null; muestras: number }
  }
  seguimiento: { preguntas_enviadas: number; respuestas_si: number; respuestas_no: number }
}
export const getMetricas = (): Promise<Metricas> => request('/metricas')

/** El operador descarta la marca de posible duplicado. */
export const descartarDuplicado = (tabla: 'necesidades' | 'reportes_danos', id: number): Promise<{ ok: boolean }> =>
  request(`/duplicados/${tabla}/${id}/descartar`, { method: 'POST' })

export const deleteNecesidad = (id: number): Promise<{ ok: boolean }> =>
  request(`/necesidades/${id}`, { method: 'DELETE' })

// ── Ofrecimientos ───────────────────────────────────────────────────────────

export const listOfrecimientos = (ciudadLabel: string): Promise<Ofrecimiento[]> =>
  request(`/ofrecimientos?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createOfrecimiento = (b: Partial<Ofrecimiento>): Promise<Ofrecimiento & { pin: string }> =>
  request('/ofrecimientos', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales') } })

export const updateOfrecimiento = (id: number, b: Record<string, unknown>): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}`, { method: 'PATCH', body: b })

export const updateOfrecimientoAdmin = (id: number, b: Record<string, unknown>): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}/admin`, { method: 'PATCH', body: b })

export const reservarOfrecimiento = (id: number, nombre: string, telefono: string): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}/reserva`, { method: 'POST', body: { nombre, telefono } })

export const liberarReserva = (id: number): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}/reserva`, { method: 'DELETE' })

export const deleteOfrecimiento = (id: number): Promise<{ ok: boolean }> =>
  request(`/ofrecimientos/${id}`, { method: 'DELETE' })

// ── Mascotas ────────────────────────────────────────────────────────────────

export const listMascotas = (ciudadLabel: string): Promise<Mascota[]> =>
  request(`/mascotas?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createMascota = (b: Partial<Mascota>): Promise<Mascota & { pin: string }> =>
  request('/mascotas', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales') } })

export const updateMascota = (id: number, b: Record<string, unknown>): Promise<Mascota> =>
  request(`/mascotas/${id}`, { method: 'PATCH', body: b })

export const updateMascotaAdmin = (id: number, b: Record<string, unknown>): Promise<Mascota> =>
  request(`/mascotas/${id}/admin`, { method: 'PATCH', body: b })

export const avistarMascota = (id: number, nombre: string, telefono: string): Promise<Mascota> =>
  request(`/mascotas/${id}/avistamiento`, { method: 'POST', body: { nombre, telefono } })

export const deleteMascota = (id: number): Promise<{ ok: boolean }> =>
  request(`/mascotas/${id}`, { method: 'DELETE' })

// ── Centros ─────────────────────────────────────────────────────────────────

export const listCentros = (ciudadLabel: string): Promise<CentroAcopio[]> =>
  request(`/centros?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createCentro = (b: Partial<CentroAcopio>): Promise<CentroAcopio> =>
  request('/centros', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales') } })

export const updateCentro = (id: number, b: Record<string, unknown>): Promise<CentroAcopio> =>
  request(`/centros/${id}`, { method: 'PATCH', body: b })

export const deleteCentro = (id: number): Promise<{ ok: boolean }> =>
  request(`/centros/${id}`, { method: 'DELETE' })

// ── Puntos de apoyo ──────────────────────────────────────────────────────────

export const listPuntosApoyo = (ciudadLabel: string): Promise<PuntoApoyo[]> =>
  request(`/puntos-apoyo?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createPuntoApoyo = (b: Partial<PuntoApoyo>): Promise<PuntoApoyo> =>
  request('/puntos-apoyo', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales') } })

export const updatePuntoApoyo = (id: number, b: Record<string, unknown>): Promise<PuntoApoyo> =>
  request(`/puntos-apoyo/${id}/admin`, { method: 'PATCH', body: b })

export const deletePuntoApoyo = (id: number): Promise<{ ok: boolean }> =>
  request(`/puntos-apoyo/${id}`, { method: 'DELETE' })

// ── Eventos (asociados a un punto de apoyo) ───────────────────────────────

export const listEventos = (ciudadLabel: string): Promise<Evento[]> =>
  request(`/eventos?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createEvento = (b: Partial<Evento> & { punto_apoyo_id: number }): Promise<Evento & { pin: string }> =>
  request('/eventos', { method: 'POST', body: b })

export const updateEventoAdmin = (id: number, b: Record<string, unknown>): Promise<Evento> =>
  request(`/eventos/${id}/admin`, { method: 'PATCH', body: b })

export const deleteEvento = (id: number): Promise<{ ok: boolean }> =>
  request(`/eventos/${id}`, { method: 'DELETE' })

// ── Noticias ────────────────────────────────────────────────────────────────

export const listNoticias = (ciudadLabel: string): Promise<Noticia[]> =>
  request(`/noticias?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createNoticia = (b: Partial<Noticia>): Promise<Noticia> =>
  request('/noticias', { method: 'POST', body: b })

export const updateNoticia = (id: number, b: Record<string, unknown>): Promise<Noticia> =>
  request(`/noticias/${id}`, { method: 'PATCH', body: b })

export const deleteNoticia = (id: number): Promise<{ ok: boolean }> =>
  request(`/noticias/${id}`, { method: 'DELETE' })

// ── Viviendas ───────────────────────────────────────────────────────────────

export const listViviendas = (ciudadLabel: string): Promise<Vivienda[]> =>
  request(`/viviendas?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createVivienda = (b: Partial<Vivienda>): Promise<Vivienda & { pin: string }> =>
  request('/viviendas', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales') } })

export const updateVivienda = (id: number, b: Record<string, unknown>): Promise<Vivienda> =>
  request(`/viviendas/${id}`, { method: 'PATCH', body: b })

export const marcarInteresado = (id: number, nombre: string, telefono: string): Promise<Vivienda> =>
  request(`/viviendas/${id}/interesado`, { method: 'POST', body: { nombre, telefono } })

export const deleteVivienda = (id: number): Promise<{ ok: boolean }> =>
  request(`/viviendas/${id}`, { method: 'DELETE' })

// ── Daños ───────────────────────────────────────────────────────────────────

export const listDanos = (ciudadLabel: string, admin = false): Promise<ReporteDano[]> =>
  request(`/danos${admin ? '/admin' : ''}?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createDano = (b: Partial<ReporteDano>): Promise<ReporteDano & { radicado: string }> =>
  request('/danos', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales') } })

export const updateDanoAdmin = (id: number, b: Record<string, unknown>): Promise<ReporteDano> =>
  request(`/danos/${id}`, { method: 'PATCH', body: b })

export const deleteDano = (id: number): Promise<{ ok: boolean }> =>
  request(`/danos/${id}`, { method: 'DELETE' })

// ── Uploads (Cloudinary: solo se guarda la URL) ─────────────────────────────

export const uploadImage = (imagen: string): Promise<{ path: string }> =>
  request('/uploads', { method: 'POST', body: { imagen } })

// ── Admin: PINs ─────────────────────────────────────────────────────────────

export const verPin = (tabla: string, id: number): Promise<{ pin: string | null }> =>
  request(`/admin/pins/${tabla}/${id}`)

export const restablecerPin = (tabla: string, id: number): Promise<{ pin: string }> =>
  request(`/admin/pins/${tabla}/${id}/reset`, { method: 'POST', body: {} })

// ── Visitas al sitio ─────────────────────────────────────────────────────────

export const listVisitas = (limit = 100): Promise<any[]> =>
  request(`/visitas/admin?limit=${limit}`)

/** Contadores de visitas para el resumen del admin. */
export const visitasResumen = (): Promise<{ total: number; hoy: number; unicos: number; ultima_visita: string | null }> =>
  request('/visitas/admin/resumen')

/** Contadores de clics agrupados por enlace (ej. cuántos lleva DSI). */
export const clicsResumen = (): Promise<{ total: number; porEnlace: { enlace: string; total: number }[] }> =>
  request('/clics/admin/resumen')

// ── Auditoría (rastro de modificaciones) ─────────────────────────────────────

export const listAuditoria = (limit = 200): Promise<any[]> =>
  request(`/auditoria?limit=${limit}`)
