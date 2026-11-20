/**
 * Funciones por recurso contra la API del backend.
 * La UI trabaja con nombres de ciudad ('Manizales'); aquí se convierten
 * a los ids que espera la API ('manizales').
 */
import { getVisitorId, request } from './client'
import type {
  CentroAcopio, Evento, LecturaCo2, Mascota, Necesidad, Noticia, Ofrecimiento, PuntoApoyo,
  ReporteDano, Sector, Vivienda, Voluntario, ZonaCo2,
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

export const verifyAdmin = (admin_password: string): Promise<{ ok: boolean }> =>
  request('/auth/verify', { method: 'POST', body: { admin_password } })

// ── Visitas (analítica anónima: IP, user-agent, referrer, path) ────────────

export const recordVisita = (b: { visitor_id?: string; path?: string; ciudad?: string; lang?: string }): Promise<{ ok: boolean; id: number }> =>
  request('/visitas', { method: 'POST', body: b })

// ── Sectores / contactos ────────────────────────────────────────────────────

export const listSectores = (ciudadLabel: string, admin = false): Promise<Sector[]> =>
  request(`/sectores${admin ? '/admin' : ''}?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createSector = (b: {
  ciudad: string; nombre: string; barrio: string; lat: number; lng: number
  descripcion: string; nivel_afectacion: string
  contacto_nombre?: string; contacto_telefono?: string
}): Promise<Sector> =>
  request('/sectores', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad), visitor_id: getVisitorId() } })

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
  request('/necesidades', { method: 'POST', body: { ...b, visitor_id: getVisitorId() } })

export const updateNecesidad = (id: number, b: Record<string, unknown>): Promise<Necesidad> =>
  request(`/necesidades/${id}`, { method: 'PATCH', body: b })

/** Valida el código de edición de una necesidad (¿es válido? ¿es el punto asociado?). */
export const validarEdicionNecesidad = (id: number, pin: string): Promise<{ ok: boolean; es_punto: boolean }> =>
  request(`/necesidades/${id}/validar-edicion`, { method: 'POST', body: { pin } })

export const updateNecesidadAdmin = (id: number, b: Record<string, unknown>): Promise<Necesidad> =>
  request(`/necesidades/${id}/admin`, { method: 'PATCH', body: b })

export const setNecesidadEstado = (id: number, estado: 'requiere' | 'atendida'): Promise<Necesidad> =>
  request(`/necesidades/${id}/estado`, { method: 'PATCH', body: { estado } })

export const setResponsable = (id: number, nombre: string, telefono: string): Promise<Necesidad> =>
  request(`/necesidades/${id}/responsable`, { method: 'POST', body: { nombre, telefono } })

/** "Yo puedo ayudar": solo teléfono; el backend envía por WhatsApp los datos de quien necesita. */
export const ayudarNecesidad = (id: number, telefono: string): Promise<{ ok: boolean; whatsapp: boolean }> =>
  request(`/necesidades/${id}/ayudar`, { method: 'POST', body: { telefono } })

export const deleteNecesidad = (id: number): Promise<{ ok: boolean }> =>
  request(`/necesidades/${id}`, { method: 'DELETE' })

/** Borrado público con el PIN que se le dio al usuario. */
export const eliminarNecesidad = (id: number, pin: string): Promise<{ ok: boolean }> =>
  request(`/necesidades/${id}/eliminar`, { method: 'POST', body: { pin } })

// ── Ofrecimientos ───────────────────────────────────────────────────────────

export const listOfrecimientos = (ciudadLabel: string): Promise<Ofrecimiento[]> =>
  request(`/ofrecimientos?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createOfrecimiento = (b: Partial<Ofrecimiento>): Promise<Ofrecimiento & { pin: string }> =>
  request('/ofrecimientos', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales'), visitor_id: getVisitorId() } })

export const updateOfrecimiento = (id: number, b: Record<string, unknown>): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}`, { method: 'PATCH', body: b })

export const reservarOfrecimiento = (id: number, nombre: string, telefono: string): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}/reserva`, { method: 'POST', body: { nombre, telefono } })

export const liberarReserva = (id: number): Promise<Ofrecimiento> =>
  request(`/ofrecimientos/${id}/reserva`, { method: 'DELETE' })

export const deleteOfrecimiento = (id: number): Promise<{ ok: boolean }> =>
  request(`/ofrecimientos/${id}`, { method: 'DELETE' })

/** Borrado público con el PIN que se le dio al usuario. */
export const eliminarOfrecimiento = (id: number, pin: string): Promise<{ ok: boolean }> =>
  request(`/ofrecimientos/${id}/eliminar`, { method: 'POST', body: { pin } })

// ── Mascotas ────────────────────────────────────────────────────────────────

export const listMascotas = (ciudadLabel: string): Promise<Mascota[]> =>
  request(`/mascotas?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createMascota = (b: Partial<Mascota>): Promise<Mascota & { pin: string }> =>
  request('/mascotas', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales'), visitor_id: getVisitorId() } })

export const updateMascota = (id: number, b: Record<string, unknown>): Promise<Mascota> =>
  request(`/mascotas/${id}`, { method: 'PATCH', body: b })

export const avistarMascota = (id: number, nombre: string, telefono: string): Promise<Mascota> =>
  request(`/mascotas/${id}/avistamiento`, { method: 'POST', body: { nombre, telefono } })

export const deleteMascota = (id: number): Promise<{ ok: boolean }> =>
  request(`/mascotas/${id}`, { method: 'DELETE' })

/** Borrado público con el PIN que se le dio al usuario. */
export const eliminarMascota = (id: number, pin: string): Promise<{ ok: boolean }> =>
  request(`/mascotas/${id}/eliminar`, { method: 'POST', body: { pin } })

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

export const createPuntoApoyo = (b: Partial<PuntoApoyo>): Promise<PuntoApoyo & { pin: string }> =>
  request('/puntos-apoyo', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales'), visitor_id: getVisitorId() } })

export const updatePuntoApoyo = (id: number, b: Record<string, unknown>): Promise<PuntoApoyo> =>
  request(`/puntos-apoyo/${id}`, { method: 'PATCH', body: b })

export const updatePuntoApoyoAdmin = (id: number, b: Record<string, unknown>): Promise<PuntoApoyo> =>
  request(`/puntos-apoyo/${id}/admin`, { method: 'PATCH', body: b })

export const deletePuntoApoyo = (id: number): Promise<{ ok: boolean }> =>
  request(`/puntos-apoyo/${id}`, { method: 'DELETE' })

/** Borrado público con el PIN que se le dio al usuario al publicar. */
export const eliminarPuntoApoyo = (id: number, pin: string): Promise<{ ok: boolean }> =>
  request(`/puntos-apoyo/${id}/eliminar`, { method: 'POST', body: { pin } })

// ── Eventos (asociados a un punto de apoyo mediante su PIN) ─────────────────

export const listEventos = (ciudadLabel: string): Promise<Evento[]> =>
  request(`/eventos?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createEvento = (b: Partial<Evento> & { punto_pin: string }): Promise<Evento & { pin: string }> =>
  request('/eventos', { method: 'POST', body: { ...b, visitor_id: getVisitorId() } })

export const updateEvento = (id: number, b: Record<string, unknown>): Promise<Evento> =>
  request(`/eventos/${id}`, { method: 'PATCH', body: b })

export const updateEventoAdmin = (id: number, b: Record<string, unknown>): Promise<Evento> =>
  request(`/eventos/${id}/admin`, { method: 'PATCH', body: b })

export const deleteEvento = (id: number): Promise<{ ok: boolean }> =>
  request(`/eventos/${id}`, { method: 'DELETE' })

/** Borrado público con el PIN que se le dio al usuario al publicar. */
export const eliminarEvento = (id: number, pin: string): Promise<{ ok: boolean }> =>
  request(`/eventos/${id}/eliminar`, { method: 'POST', body: { pin } })

// ── Voluntarios ("Yo te ayudo" en el detalle de cualquier reporte) ──────────

export const listVoluntarios = (tabla: string, registroId: number): Promise<Voluntario[]> =>
  request(`/voluntarios?tabla=${encodeURIComponent(tabla)}&registro_id=${registroId}`)

export const registrarVoluntario = (b: { tabla: string; registro_id: number; nombre: string; telefono: string; tipo?: 'persona' | 'punto'; punto_pin?: string; mensaje?: string }): Promise<{ ok: boolean; id: number; whatsapp: boolean }> =>
  request('/voluntarios', { method: 'POST', body: { ...b, visitor_id: getVisitorId() } })

// ── Buscador (PIN o teléfono) ─────────────────────────────────────────────

export interface ResultadoBusqueda {
  tipo: string; tabla: string; id: number
  titulo: string; detalle: string; telefono: string; ciudad: string
  lat: number | null; lng: number | null; imagen: string | null
  coincidencia: 'pin' | 'telefono' | 'texto'
}

export const buscarReportes = (q: string): Promise<ResultadoBusqueda[]> =>
  request(`/buscar?q=${encodeURIComponent(q)}`)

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
  request('/viviendas', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales'), visitor_id: getVisitorId() } })

export const updateVivienda = (id: number, b: Record<string, unknown>): Promise<Vivienda> =>
  request(`/viviendas/${id}`, { method: 'PATCH', body: b })

export const marcarInteresado = (id: number, nombre: string, telefono: string): Promise<Vivienda> =>
  request(`/viviendas/${id}/interesado`, { method: 'POST', body: { nombre, telefono } })

export const deleteVivienda = (id: number): Promise<{ ok: boolean }> =>
  request(`/viviendas/${id}`, { method: 'DELETE' })

/** Borrado público con el PIN que se le dio al usuario. */
export const eliminarVivienda = (id: number, pin: string): Promise<{ ok: boolean }> =>
  request(`/viviendas/${id}/eliminar`, { method: 'POST', body: { pin } })

// ── Daños ───────────────────────────────────────────────────────────────────

export const listDanos = (ciudadLabel: string, admin = false): Promise<ReporteDano[]> =>
  request(`/danos${admin ? '/admin' : ''}?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const createDano = (b: Partial<ReporteDano>): Promise<ReporteDano & { radicado: string }> =>
  request('/danos', { method: 'POST', body: { ...b, ciudad: cityId(b.ciudad ?? 'Manizales'), visitor_id: getVisitorId() } })

export const updateDanoAdmin = (id: number, b: Record<string, unknown>): Promise<ReporteDano> =>
  request(`/danos/${id}`, { method: 'PATCH', body: b })

/** Consulta pública de un reporte de daños por su número de radicado. */
export const consultarDano = (radicado: string): Promise<ReporteDano> =>
  request(`/danos/${encodeURIComponent(radicado)}`)

export const deleteDano = (id: number): Promise<{ ok: boolean }> =>
  request(`/danos/${id}`, { method: 'DELETE' })

/** Edición pública de un reporte de daños con el número de radicado. */
export const editarDano = (id: number, b: Record<string, unknown>): Promise<ReporteDano> =>
  request(`/danos/${id}/editar`, { method: 'POST', body: b })

/** Borrado público de un reporte de daños con el número de radicado. */
export const eliminarDano = (id: number, radicado: string): Promise<{ ok: boolean }> =>
  request(`/danos/${id}/eliminar`, { method: 'POST', body: { radicado } })

// ── Uploads (Cloudinary: solo se guarda la URL) ─────────────────────────────

export const uploadImage = (imagen: string): Promise<{ path: string }> =>
  request('/uploads', { method: 'POST', body: { imagen } })

// ── Admin: PINs ─────────────────────────────────────────────────────────────

export const verPin = (tabla: string, id: number): Promise<{ pin: string | null }> =>
  request(`/admin/pins/${tabla}/${id}`)

export const restablecerPin = (tabla: string, id: number): Promise<{ pin: string }> =>
  request(`/admin/pins/${tabla}/${id}/reset`, { method: 'POST', body: {} })

// ── Monitoreo ionosférico CO₂ (Patente UNAL NC2022-0005468) ────────────────

export const listZonasCo2 = (ciudadLabel: string): Promise<ZonaCo2[]> =>
  request(`/co2/zonas?ciudad=${encodeURIComponent(cityId(ciudadLabel))}`)

export const listLecturasCo2 = (estacionId: number, limit = 15): Promise<LecturaCo2[]> =>
  request(`/co2/lecturas?estacion_id=${estacionId}&limit=${limit}`)

interface FallbackSeed {
  id: number
  codigo: string
  ciudad: string
  nombre: string
  barrio: string
  zona: 'zona_1' | 'zona_2'
  lat: number
  lng: number
  radio_m: number
  baseAnePct: number
  oscilacionPct: number
  fase: number
  f0RefMhz: number
}

const FALLBACK_CO2_SEEDS: FallbackSeed[] = [
  { id: 9001, codigo: '100b-MZL-REF', ciudad: 'manizales', nombre: 'Reserva Forestal Río Blanco (Zona 2 · Referencia)', barrio: 'Río Blanco', zona: 'zona_2', lat: 5.0785, lng: -75.4375, radio_m: 950, baseAnePct: 0, oscilacionPct: 0, fase: 0, f0RefMhz: 14.6 },
  { id: 9002, codigo: '100a-MZL-IND', ciudad: 'manizales', nombre: 'Zona Industrial Maltería (Dispositivo 100a)', barrio: 'Maltería', zona: 'zona_1', lat: 5.0342, lng: -75.4495, radio_m: 1250, baseAnePct: 15.8, oscilacionPct: 2.8, fase: 0.4, f0RefMhz: 14.6 },
  { id: 9003, codigo: '100c-MZL-CEN', ciudad: 'manizales', nombre: 'Centro Histórico / Plaza de Bolívar (Dispositivo 100c)', barrio: 'Centro', zona: 'zona_1', lat: 5.0689, lng: -75.5174, radio_m: 1050, baseAnePct: 11.4, oscilacionPct: 3.2, fase: 1.1, f0RefMhz: 14.6 },
  { id: 9004, codigo: '100d-MZL-CAB', ciudad: 'manizales', nombre: 'Sector El Cable / Av. Santander (Dispositivo 100d)', barrio: 'El Cable', zona: 'zona_1', lat: 5.0562, lng: -75.4865, radio_m: 950, baseAnePct: 6.1, oscilacionPct: 1.6, fase: 2.1, f0RefMhz: 14.6 },
  { id: 9005, codigo: '100e-MZL-YAR', ciudad: 'manizales', nombre: 'Ecoparque Los Yarumos / La Nubia (Dispositivo 100e)', barrio: 'Los Yarumos', zona: 'zona_1', lat: 5.0395, lng: -75.4715, radio_m: 900, baseAnePct: 1.15, oscilacionPct: 0.45, fase: 0.7, f0RefMhz: 14.6 },
  { id: 9006, codigo: '100b-PEI-REF', ciudad: 'pereira', nombre: 'Santuario Otún Quimbaya (Zona 2 · Referencia)', barrio: 'La Florida', zona: 'zona_2', lat: 4.7365, lng: -75.587, radio_m: 950, baseAnePct: 0, oscilacionPct: 0, fase: 0.2, f0RefMhz: 14.5 },
  { id: 9007, codigo: '100a-PEI-IND', ciudad: 'pereira', nombre: 'Corredor Dosquebradas / La Popa (Dispositivo 100a)', barrio: 'La Popa', zona: 'zona_1', lat: 4.8285, lng: -75.6768, radio_m: 1200, baseAnePct: 13.9, oscilacionPct: 2.3, fase: 1.7, f0RefMhz: 14.5 },
  { id: 9008, codigo: '100b-AXM-REF', ciudad: 'armenia', nombre: 'Bosque Jardín Botánico del Quindío (Zona 2 · Referencia)', barrio: 'Calarcá / Sur', zona: 'zona_2', lat: 4.5045, lng: -75.6505, radio_m: 900, baseAnePct: 0, oscilacionPct: 0, fase: 0.5, f0RefMhz: 14.4 },
  { id: 9009, codigo: '100a-AXM-CEN', ciudad: 'armenia', nombre: 'Corredor Vial Terminal / Centro (Dispositivo 100a)', barrio: 'Centro', zona: 'zona_1', lat: 4.5339, lng: -75.6811, radio_m: 1050, baseAnePct: 7.4, oscilacionPct: 2.2, fase: 1.3, f0RefMhz: 14.4 },
  { id: 9010, codigo: '100b-CLO-REF', ciudad: 'cali', nombre: 'Ecoparque Cerro de las Tres Cruces (Zona 2 · Referencia)', barrio: 'Normandía', zona: 'zona_2', lat: 3.4675, lng: -76.555, radio_m: 1000, baseAnePct: 0, oscilacionPct: 0, fase: 0.3, f0RefMhz: 14.8 },
  { id: 9011, codigo: '100a-CLO-ACO', ciudad: 'cali', nombre: 'Zona Industrial Acopi / Yumbo Sur (Dispositivo 100a)', barrio: 'Acopi', zona: 'zona_1', lat: 3.4955, lng: -76.5085, radio_m: 1350, baseAnePct: 16.4, oscilacionPct: 2.7, fase: 0.9, f0RefMhz: 14.8 },
]

function simularZonasCo2Fallback(ciudadLabel: string): ZonaCo2[] {
  const cId = cityId(ciudadLabel)
  const tick = Math.floor(Date.now() / 35_000)
  const nowIso = new Date().toISOString()
  const ciudadSeeds = FALLBACK_CO2_SEEDS.filter(s => s.ciudad === cId)
  if (!ciudadSeeds.length) return []

  const ref = ciudadSeeds.find(s => s.zona === 'zona_2')
  const f0Ref = (ref?.f0RefMhz ?? 14.6) + 0.08 * Math.sin(tick * 0.4 + (ref?.fase ?? 0))
  const neRef = Number(((f0Ref * f0Ref) / 9).toFixed(4))

  return ciudadSeeds.map((s) => {
    const fMod = Number((335 + 30 * Math.sin(tick * 0.7 + s.fase)).toFixed(1))
    if (s.zona === 'zona_2') {
      const m = [f0Ref - 0.03, f0Ref, f0Ref + 0.04].map(f => Number(((f * f) / 9).toFixed(4)))
      return {
        id: s.id,
        codigo: s.codigo,
        ciudad: s.ciudad,
        nombre: s.nombre,
        barrio: s.barrio,
        zona: s.zona,
        lat: s.lat,
        lng: s.lng,
        radio_m: s.radio_m,
        activa: true,
        ultima_lectura: {
          id: tick * 100 + s.id,
          estacion_id: s.id,
          referencia_id: s.id,
          vm_mv: Number((f0Ref / 10).toFixed(4)),
          f_mod_hz: fMod,
          f0_mhz: Number(f0Ref.toFixed(4)),
          muestras_ne: m,
          ne_zona: neRef,
          ne_referencia: neRef,
          asimetria_pct: 0,
          nivel: 'baja',
          alerta_activa: false,
          origen: 'simulado',
          created_at: nowIso,
        },
      }
    }

    const rawAne = s.baseAnePct + s.oscilacionPct * Math.sin(tick * 0.55 + s.fase)
    const targetAne = Math.max(0.3, Math.min(24, rawAne))
    const ratio = targetAne / 100
    const ne1Target = neRef * ((1 - ratio) / (1 + ratio))
    const f0Center = Math.sqrt(9 * ne1Target)
    const muestrasF0 = [f0Center - 0.04, f0Center + 0.02, f0Center + 0.01]
    const muestrasNe = muestrasF0.map(f => Number(((f * f) / 9).toFixed(4)))
    const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / 3).toFixed(4))
    const f0Avg = Number((muestrasF0.reduce((a, b) => a + b, 0) / 3).toFixed(4))
    const ane = Number(((Math.abs(neZona - neRef) / (neZona + neRef)) * 100).toFixed(2))
    const nivel: LecturaCo2['nivel'] = ane > 10 ? 'alta' : ane >= 2 ? 'sin_definir' : 'baja'

    return {
      id: s.id,
      codigo: s.codigo,
      ciudad: s.ciudad,
      nombre: s.nombre,
      barrio: s.barrio,
      zona: s.zona,
      lat: s.lat,
      lng: s.lng,
      radio_m: s.radio_m,
      activa: true,
      referencia_nombre: ref?.nombre,
      ultima_lectura: {
        id: tick * 100 + s.id,
        estacion_id: s.id,
        referencia_id: ref?.id ?? null,
        vm_mv: Number((f0Avg / 10).toFixed(4)),
        f_mod_hz: fMod,
        f0_mhz: f0Avg,
        muestras_ne: muestrasNe,
        ne_zona: neZona,
        ne_referencia: neRef,
        asimetria_pct: ane,
        nivel,
        alerta_activa: nivel === 'alta',
        origen: 'simulado',
        created_at: nowIso,
      },
    }
  })
}

export const listZonasCo2Safe = async (ciudadLabel: string): Promise<ZonaCo2[]> => {
  try {
    const res = await listZonasCo2(ciudadLabel)
    return Array.isArray(res) && res.length > 0 ? res : simularZonasCo2Fallback(ciudadLabel)
  } catch {
    return simularZonasCo2Fallback(ciudadLabel)
  }
}
