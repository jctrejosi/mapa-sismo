import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import type { CSSProperties } from 'react'
import L from 'leaflet'
import { addBaseLayer } from '../mapTiles'
import 'leaflet/dist/leaflet.css'
import type { Store, Necesidad, ZonaCo2 } from '../store'
import { TIPOS_NECESIDAD, TIPOS_NECESIDAD_GRUPOS, ICONO_PUNTO_APOYO, TIPOS_AYUDA, NEED_LAYERS, needKey, needIcon, needLabel } from '../data/mock'
import Modal from '../components/Modal'
import PinModal from '../components/PinModal'
import ChatbotWidget from '../components/ChatbotWidget'
import AceptaTerminos, { useAceptacionTerminos } from '../components/AceptaTerminos'
import { useUbicacionUsuario } from '../services/useUbicacionUsuario'
import { consultarRutas } from '../services/rutas'
import { destinosParaRutas, distanciaMetros, formatearDistancia, formatearDuracion, mejorarConRutas, ordenarPorCercania, type Cercano, type RutaCalculada } from '../cercania'
import ImageInput from '../components/ImageInput'
import MiniMapPicker from '../components/MiniMapPicker'
import { geocode as geocodificar } from '../api/geo'
import SaverImg from '../components/SaverImg'
import { isSaverOn, mapPerformanceOptions } from '../saver'
import { uploadImage, listVoluntarios, buscarReportes, validarEdicionNecesidad } from '../api'
import { BellIcon, CalendarIcon, CircleCheckBigIcon, ClipboardListIcon, EyeIcon, EyeOffIcon, HandHeartIcon, HandIcon, HouseIcon, LayersIcon, LifeBuoyIcon, LocateFixedIcon, LockIcon, MapPinIcon, PaperclipIcon, PenLineIcon, PencilIcon, PhoneIcon, RadioTowerIcon, ReceiptIcon, RefreshCwIcon, SearchIcon, StoreIcon, Trash2Icon, TreePineIcon, XIcon } from 'lucide-react'
import { Emo, svg, svgOf } from '../icons'

// Todos los marcadores usan divIcon con la paleta UN (no se usa el pin por defecto).

/** Tipo de reporte (frontend) → nombre de tabla (backend) para "Yo te ayudo". */
const tablaDeTipo: Record<string, string> = {
  necesidad: 'necesidades',
  ofrecimiento: 'ofrecimientos',
  mascota: 'mascotas_perdidas',
  vivienda: 'viviendas',
  dano: 'reportes_danos',
  evento: 'eventos',
  punto: 'puntos_apoyo',
}

/** Íconos del buscador según el tipo de resultado. */
const RESULT_ICONS: Record<string, string> = {
  necesidad: '🆘',
  ofrecimiento: '🤝',
  mascota: '🐾',
  vivienda: '🏠',
  dano: '🏚️',
  evento: '📅',
  punto: '🏪',
}

/** Etiqueta + tono del estado actual de un reporte (para el detalle y popups). */
function estadoDe(live: any, tipo: string): { label: string; cls: string } | null {
  switch (tipo) {
    case 'necesidad':
      if (live.estado === 'atendida') return { label: 'Atendida', cls: 'tag-green' }
      if (live.responsable) return { label: 'En proceso', cls: 'tag-orange' }
      return { label: 'Sin ayuda', cls: 'tag-red' }
    case 'ofrecimiento':
      if (live.estado === 'entregado') return { label: 'Entregado', cls: 'tag-green' }
      if (live.reservado_por) return { label: 'Reservado', cls: 'tag-orange' }
      return { label: 'Disponible', cls: 'tag-green' }
    case 'mascota':
      return live.estado === 'encontrado'
        ? { label: 'Encontrada', cls: 'tag-green' }
        : { label: 'Perdida', cls: 'tag-red' }
    case 'vivienda':
      return live.estado === 'ocupado'
        ? { label: 'Ocupada', cls: 'tag-gray' }
        : { label: 'Disponible', cls: 'tag-green' }
    case 'dano':
      if (live.estado === 'visitado') return { label: 'Visitado', cls: 'tag-green' }
      if (live.estado === 'visita_programada') return { label: 'Visita programada', cls: 'tag-orange' }
      return { label: 'Pendiente', cls: 'tag-red' }
    case 'evento':
      return live.activo
        ? { label: 'Activo', cls: 'tag-green' }
        : { label: 'Inactivo', cls: 'tag-gray' }
    default:
      return null
  }
}

/** Estados a los que se puede cambiar con el PIN desde el detalle. */
const ESTADOS_OPCIONES: Record<string, { value: string; label: string }[]> = {
  necesidad: [
    { value: 'requiere', label: 'Requiere ayuda' },
    { value: 'atendida', label: 'Atendida' },
  ],
  ofrecimiento: [
    { value: 'disponible', label: 'Disponible' },
    { value: 'entregado', label: 'Entregado' },
  ],
  mascota: [
    { value: 'perdido', label: 'Perdida' },
    { value: 'encontrado', label: 'Encontrada' },
  ],
  vivienda: [
    { value: 'disponible', label: 'Disponible' },
    { value: 'ocupado', label: 'Ocupada' },
  ],
  dano: [
    { value: 'pendiente', label: 'Pendiente' },
    { value: 'visita_programada', label: 'Visita programada' },
    { value: 'visitado', label: 'Visitado' },
  ],
  evento: [
    { value: 'activo', label: 'Activo' },
    { value: 'inactivo', label: 'Inactivo' },
  ],
}

interface Props {
  store: Store
  setPage: (p: string) => void
  openReportes?: number
  openAyuda?: number
  /** Punto al que debe volar el mapa (p. ej. el SOS de la alerta de cercanía). */
  focusSos?: { lat: number; lng: number; tick: number } | null
}

/**
 * Geocodificación inversa: lat/lng → dirección legible (calle/carrera/número,
 * barrio, ciudad). Prioriza Nominatim porque da el detalle de vía y número;
 * BigDataCloud queda como respaldo (sin API key).
 */
async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=es&addressdetails=1`
    )
    if (res.ok) {
      const d = await res.json()
      if (d.display_name) return d.display_name
      const a = d.address ?? {}
      const street = [a.road, a.house_number].filter(Boolean).join(' ')
      const parts = [street, a.neighbourhood || a.suburb, a.city || a.town || a.village, a.state, a.country].filter(Boolean)
      if (parts.length) return parts.join(', ')
    }
  } catch { /* probar fallback */ }
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=es`
    )
    if (res.ok) {
      const d = await res.json()
      const parts = [d.locality || d.city, d.principalSubdivision, d.countryName].filter(Boolean)
      if (parts.length) return parts.join(', ')
    }
  } catch { /* sin conexión */ }
  return null
}

function getStatusColor(estado: string) {
  if (estado === 'requiere') return '#d7263d'
  if (estado === 'en_proceso') return '#e8890c'
  if (estado === 'atendido') return '#16a34a'
  return '#9AA0AC'
}

/**
 * Clasificación visual y diagnóstica según la patente UNAL NC2022-0005468:
 * - Zona 2: referencia libre de contaminación
 * - < 2 %: contaminación baja
 * - 2 % – 10 %: zona aún sin definir
 * - > 10 %: contaminación alta (alerta temprana)
 */
function co2Meta(z: ZonaCo2) {
  const l = z.ultima_lectura
  const isRef = z.zona === 'zona_2'
  const ane = l?.asimetria_pct ?? 0
  const nivel = l?.nivel ?? 'baja'

  if (isRef) {
    return {
      isRef: true,
      ane,
      nivel,
      color: '#0f766e',
      fillColor: '#14b8a6',
      fillOpacity: 0.09,
      badgeBg: '#0f766e',
      badgeText: '#ffffff',
      shortBadge: 'REF Z2',
      estadoLabel: 'ZONA 2 · REFERENCIA LIMPIA',
      estadoCorto: 'Referencia',
    }
  }
  if (nivel === 'alta') {
    return {
      isRef: false,
      ane,
      nivel,
      color: '#b91c1c',
      fillColor: '#ef4444',
      fillOpacity: 0.14,
      badgeBg: '#b91c1c',
      badgeText: '#ffffff',
      shortBadge: `${ane.toFixed(1)}% CO₂`,
      estadoLabel: 'ALERTA ALTA (> 10 %) · CONTAMINACIÓN CO₂',
      estadoCorto: 'Alerta >10%',
    }
  }
  if (nivel === 'sin_definir') {
    return {
      isRef: false,
      ane,
      nivel,
      color: '#b45309',
      fillColor: '#f59e0b',
      fillOpacity: 0.11,
      badgeBg: '#b45309',
      badgeText: '#ffffff',
      shortBadge: `${ane.toFixed(1)}% CO₂`,
      estadoLabel: 'ZONA SIN DEFINIR (2 % – 10 %)',
      estadoCorto: 'En obs.',
    }
  }
  return {
    isRef: false,
    ane,
    nivel,
    color: '#15803d',
    fillColor: '#16a34a',
    fillOpacity: 0.11,
    badgeBg: '#15803d',
    badgeText: '#ffffff',
    shortBadge: `${ane.toFixed(1)}% CO₂`,
    estadoLabel: 'CONTAMINACIÓN BAJA (< 2 %)',
    estadoCorto: 'Baja <2%',
  }
}

/** Carousel simple para mostrar las imágenes del detalle de un reporte. */
function DetailImageCarousel({ images }: { images: string[] }) {
  const [idx, setIdx] = useState(0)
  if (images.length === 0) return null
  const current = images[Math.min(idx, images.length - 1)]
  return (
    <div style={{ margin: '0 0 12px' }}>
      <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', background: 'var(--c-bg)' }}>
        <SaverImg src={current} alt="Imagen del reporte" style={{ width: '100%', height: 220, objectFit: 'cover', display: 'block' }} />
        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setIdx(i => (i === 0 ? images.length - 1 : i - 1))}
              style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30, borderRadius: 999, background: 'rgba(0,0,0,0.45)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}
              aria-label="Anterior"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => setIdx(i => (i === images.length - 1 ? 0 : i + 1))}
              style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30, borderRadius: 999, background: 'rgba(0,0,0,0.45)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}
              aria-label="Siguiente"
            >
              ›
            </button>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div style={{ display: 'flex', gap: 5, justifyContent: 'center', marginTop: 6 }}>
          {images.map((_, i) => (
            <span key={i} style={{ width: 6, height: 6, borderRadius: 999, background: i === idx ? '#5b34c9' : 'var(--c-border-strong)' }} />
          ))}
        </div>
      )}
    </div>
  )
}


export default function MapPage({ store, setPage, openReportes = 0, openAyuda = 0, focusSos = null }: Props) {
  // Habeas Data: el reporte pide teléfono, así que no se envía sin la autorización de tratamiento de datos.
  const { aceptado: aceptoTerminos } = useAceptacionTerminos()
  // «Dónde estoy»: punto azul en el mapa y orden por cercanía. La posición se queda en el teléfono; al
  // servidor solo viaja (en el cuerpo de un POST, sin guardarse) para calcular la distancia por calles.
  const { pos: miPos, estado: estadoUbicacion } = useUbicacionUsuario(true)
  const [orden, setOrden] = useState<'recientes' | 'cercanos'>('recientes')
  const [rutas, setRutas] = useState<RutaCalculada[] | null>(null)
  const miUbicacionRef = useRef<{ punto: any; precision: any; map: any } | null>(null)
  const consultaRutasRef = useRef<{ id: number; pos: { lat: number; lng: number } | null; en: number }>({ id: 0, pos: null, en: 0 })
  const { ciudad, sectores, necesidades, puntosApoyo, eventos, mascotas, danos, noticias, ofrecimientos, viviendas, zonasCo2,
    notificaciones, markAllRead,
    addSector, addNecesidad, addMascota, addDano, updateNecesidad, registrarVoluntario, getSectorEstado,
    eliminarNecesidad, updateOfrecimiento, eliminarOfrecimiento, updateMascota, eliminarMascota,
    updateVivienda, eliminarVivienda, editarDano, eliminarDano, updateEvento, eliminarEvento } = store

  const isColombia = ciudad === 'Colombia'
  // El mapa y los reportes siempre muestran TODAS las ciudades: el selector del
  // header solo cambia el foco (centro/zoom del mapa), nunca oculta registros.
  const matchesCiudad = (_c: string | null) => true

  const mapRef = useRef<any>(null)
  const mapInstance = useRef<any>(null)
  const markersRef = useRef<any[]>([])
  const danoMarkersRef = useRef<any[]>([])
  const puntoMarkersRef = useRef<any[]>([])
  const eventoMarkersRef = useRef<any[]>([])
  const co2MarkersRef = useRef<any[]>([])
  const sosMarkerRef = useRef<any>(null)
  // Registro de payloads de detalle por clave, para los botones de los popups
  const detailRegistry = useRef<Record<string, any>>({})
  const openDetailRef = useRef<(key: string) => void>(() => {})
  const [mapReady, setMapReady] = useState(false)
  const [layers, setLayers] = useState<Record<string, boolean>>(() => ({
    ...Object.fromEntries(NEED_LAYERS.map(t => [t.key, true])),
    puntos: true,
    danos: true,
    eventos: true,
    co2: true,
  }))
  const [capasOpen, setCapasOpen] = useState(false)
  const toggleLayer = (key: string) => {
    setLayers(prev => {
      const keys = Object.keys(prev)
      const allOn = keys.every(k => prev[k])
      if (allOn) {
        // "Solo este": con todas activas, un clic deja activa SOLO esta capa
        return Object.fromEntries(keys.map(k => [k, k === key]))
      }
      // Con algunas inactivas: se activa/desactiva una por una
      return { ...prev, [key]: !prev[key] }
    })
  }
  // Mobile UX
  const [sheetState, setSheetState] = useState<'collapsed' | 'peek' | 'full'>('collapsed')
  const [notifPanelOpen, setNotifPanelOpen] = useState(false)
  const [notifModalOpen, setNotifModalOpen] = useState(false)
  const [reportesModalOpen, setReportesModalOpen] = useState(false)
  // Detalle del reporte seleccionado (se abre al hacer click en un ítem)
  const [detailItem, setDetailItem] = useState<any | null>(null)

  // El tab «Reportes» del navbar navega al mapa y pide abrir el popup de reportes.
  useEffect(() => {
    if (openReportes > 0) setReportesModalOpen(true)
  }, [openReportes])
  useEffect(() => {
    if (openAyuda > 0) handleNecesitoAyuda()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAyuda])
  // Voluntarios registrados para el reporte del detalle abierto
  const [detailHelpers, setDetailHelpers] = useState<any[]>([])
  // 🔍 Buscador de reportes por PIN, teléfono o descripción
  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState<any[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const searchTimer = useRef<number | null>(null)
  // Intentos fallidos de ubicación (tras 3 se muestra el modal de aviso)
  const [locationAttempts, setLocationAttempts] = useState(0)
  const locationAttemptsRef = useRef(0)
  const [showLocationWarning, setShowLocationWarning] = useState(false)
  const [pickedLatLng, setPickedLatLng] = useState<{ lat: number; lng: number } | null>(null)
  const [buscandoUbicacion, setBuscandoUbicacion] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)
  const geoAddrTimer = useRef<number | null>(null)
  const [showNeedModal, setShowNeedModal] = useState<number | null>(null) // sector_id
  const [helpTarget, setHelpTarget] = useState<{ tabla: string; id: number; titulo: string } | null>(null)
  const [showUpdateModal, setShowUpdateModal] = useState<number | null>(null) // need_id
  // Editar/eliminar cualquier reporte público con el código (PIN/radicado)
  const [editReport, setEditReport] = useState<{ tipo: string; id: number; titulo: string; sectorId?: number } | null>(null)
  const [editStep, setEditStep] = useState<'pin' | 'form'>('pin')
  // true cuando el código ingresado es el PIN del punto de apoyo asociado: en ese
  // caso solo se permite cambiar el estado (no nombre/descripción).
  const [editEsPunto, setEditEsPunto] = useState(false)
  const [editForm, setEditForm] = useState({ pin: '', direccion: '', descripcion: '', imagen: null as string | null, estado: '' })
  const [deleteReport, setDeleteReport] = useState<{ tipo: string; id: number; titulo: string } | null>(null)
  const [deletePin, setDeletePin] = useState('')
  const [pinResult, setPinResult] = useState<string | null>(null)
  const [radicadoResult, setRadicadoResult] = useState<string | null>(null)
  // Popup temporal (toast) que se autodespide: no usa alert() bloqueante
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null)
  const toastTimer = useRef<number | null>(null)
  const showToast = (msg: string, tone: 'success' | 'error' = 'success') => {
    setToast({ msg, tone })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 4000)
  }

  // Centro de reportes (panel de notificaciones por secciones)
  const [openSection, setOpenSection] = useState<string | null>('actividad')
  // Filtro por estado con checks: pendientes / en proceso / resueltos
  const [nEstado, setNEstado] = useState({ pendientes: true, proceso: true, resueltos: true })
  const [oFilter, setOFilter] = useState('disponibles')
  const [dFilter, setDFilter] = useState('pendientes')

  // Report form state
  const [rForm, setRForm] = useState({
    nombre: '', detalles: '', contactoTel: '',
    imagen: null as string | null,
    tipoAyuda: 'Otro',
  })
  // Need form
  const [nForm, setNForm] = useState({
    tipo: 'Comida y agua', cantidad: '', prioridad: 'alta' as const,
    detalles: '', reportado_por: '', telefono: '', imagen: null as string | null
  })
  // Help form — quién va a ayudar (persona o punto de apoyo) + su PIN si aplica
  const [hForm, setHForm] = useState({ nombre: '', telefono: '', tipo: 'persona' as 'persona' | 'punto', puntoPin: '' })
  // Adjuntar evidencias al reporte (galería tipo eventos, con descripción)
  const [evidenciaModal, setEvidenciaModal] = useState<{ id: number; actuales: { url: string; descripcion: string }[] } | null>(null)
  const [evForm, setEvForm] = useState({ imagen: null as string | null, descripcion: '', pin: '' })
  // Update form
  const [uForm, setUForm] = useState({
    cantidad: '', prioridad: 'alta' as const, detalles: '', estado: 'requiere' as const,
    imagen: null as string | null, pin: ''
  })

  const ciudadSectores = sectores.filter(s => matchesCiudad(s.ciudad) && s.estado === 'activo')
  const unreadCount = notificaciones.filter(n => !n.leida).length

  // Reportes pendientes de ser atendidos (necesidades sin responsable), más recientes primero.
  const pendingTodos = necesidades
    .filter(n => n.estado === 'requiere' && !n.responsable && ciudadSectores.some(s => s.id === n.sector_id))
    .sort((a, b) => {
      const ta = new Date(a.fecha || '').getTime() || 0
      const tb = new Date(b.fecha || '').getTime() || 0
      return tb - ta || b.id - a.id
    })

  const todayStr = new Date().toLocaleDateString('en-CA')
  const isToday = (iso?: string | null) => !!iso && (iso.length <= 10 ? iso : iso.slice(0, 10)) === todayStr

  // Los 5 más recientes para los paneles existentes.
  const pendingNeeds = pendingTodos.slice(0, 5)

  // Campana (desktop): 10 de hoy si hubo suficiente actividad, si no 5 recientes.
  const pendingHoy = pendingTodos.filter(n => isToday(n.fecha))
  const pendingNotif = pendingHoy.length >= 10 ? pendingHoy.slice(0, 10) : pendingTodos.slice(0, 5)

  // ── Orden por cercanía ──
  // Se calcula por SECTOR (muchos reportes comparten sector): primero en línea recta para todos y, con
  // OSRM disponible, los 12 sectores más cercanos con reportes pendientes se afinan por calles.
  const sectoresPorCercania = useMemo(() => {
    if (!miPos) return null
    const activos = sectores.filter(s => s.estado === 'activo')
    const base = ordenarPorCercania(activos, miPos, s => ({ lat: s.lat, lng: s.lng }))
    return rutas ? mejorarConRutas(base, rutas, s => s.id) : base
  }, [miPos, sectores, rutas])
  const cercaniaSector = useMemo(() => {
    const m = new Map<number, { c: Cercano<(typeof sectores)[number]>; rank: number }>()
    sectoresPorCercania?.forEach((c, rank) => m.set(c.item.id, { c, rank }))
    return m
  }, [sectoresPorCercania])
  const ordenCercano = orden === 'cercanos' && !!miPos
  /** «a 1,2 km · 6 min en coche» o «a 1,2 km en línea recta»; null si no hay posición del usuario. */
  const textoCercania = (sectorId: number): string | null => {
    const c = cercaniaSector.get(sectorId)?.c
    if (!c || c.metros === null) return null
    return c.porCalles && c.segundos !== null
      ? `a ${formatearDistancia(c.metros)} · ${formatearDuracion(c.segundos)} en coche`
      : `a ${formatearDistancia(c.metros)} en línea recta`
  }

  /** Los 10 pendientes más cercanos (el modal «Reportes pendientes» en orden por cercanía). */
  const pendingCercanos = ordenCercano
    ? pendingTodos.slice()
        .sort((a, b) => (cercaniaSector.get(a.sector_id)?.rank ?? Number.MAX_SAFE_INTEGER) - (cercaniaSector.get(b.sector_id)?.rank ?? Number.MAX_SAFE_INTEGER))
        .slice(0, 10)
    : pendingNotif

  useEffect(() => {
    if (orden !== 'cercanos' || !miPos) {
      setRutas(null)
      // Al salir del modo «cercanos» se olvida la posición consultada: al volver hay que pedir de nuevo.
      consultaRutasRef.current = { ...consultaRutasRef.current, pos: null }
      return
    }
    const previa = consultaRutasRef.current
    // No se vuelve a consultar por un movimiento pequeño: solo si se movió 150 m o pasaron 2 minutos.
    if (previa.pos && distanciaMetros(previa.pos, miPos) < 150 && Date.now() - previa.en < 120_000) return
    const conPendientes = new Set(pendingTodos.map(n => n.sector_id))
    const candidatos = sectores.filter(s => s.estado === 'activo' && conPendientes.has(s.id))
    const base = ordenarPorCercania(candidatos, miPos, s => ({ lat: s.lat, lng: s.lng }))
    const destinos = destinosParaRutas(base, 12, s => ({ lat: s.lat, lng: s.lng }), s => s.id)
    const id = previa.id + 1
    consultaRutasRef.current = { id, pos: { lat: miPos.lat, lng: miPos.lng }, en: Date.now() }
    // Solo cuenta la última consulta: una respuesta tardía de una posición vieja se descarta.
    consultarRutas(miPos, destinos).then(r => { if (consultaRutasRef.current.id === id) setRutas(r) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orden, miPos?.lat, miPos?.lng, sectores.length])

  // Actividad reciente derivada de los datos reales de la API. No filtra por
  // antigüedad: muestra los últimos reportes disponibles de todas las entidades.
  const reciente = useMemo(() => {
    const ts = (iso?: string | null) => {
      if (!iso) return 0
      const t = new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : iso).getTime()
      return Number.isFinite(t) ? t : 0
    }
    const items: Array<{ key: string; type: string; mensaje: string; ciudad: string | null; at: string; ts: number; detail?: any }> = []

    necesidades.forEach(n => {
      const s = sectores.find(x => x.id === n.sector_id)
      items.push({
        key: `n${n.id}`,
        type: 'necesidad',
        mensaje: `Nueva necesidad: ${n.tipo}${n.cantidad ? ` (${n.cantidad})` : ''}`,
        ciudad: s?.ciudad ?? ciudad,
        at: n.fecha,
        ts: ts(n.fecha),
        detail: {
          titulo: `${n.tipo}`,
          detalle: n.descripcion || undefined,
          ubicacion: s?.nombre,
          telefono: n.telefono_reporta,
          lat: s?.lat, lng: s?.lng,
          imagenes: n.imagen ? [n.imagen] : undefined,
          editable: { tipo: 'necesidad', id: n.id, sectorId: n.sector_id },
        },
      })
    })
    ofrecimientos.forEach(o => {
      if (!matchesCiudad(o.ciudad)) return
      items.push({
        key: `o${o.id}`, type: 'ofrecimiento', mensaje: `Nuevo ofrecimiento: ${o.tipo}`, ciudad: o.ciudad, at: o.fecha, ts: ts(o.fecha),
        detail: {
          titulo: `${o.tipo}`,
          detalle: o.descripcion || undefined,
          telefono: o.telefono_ofrece,
          imagenes: o.imagen ? [o.imagen] : undefined,
          editable: { tipo: 'ofrecimiento', id: o.id },
        },
      })
    })
    danos.forEach(d => {
      if (!matchesCiudad(d.ciudad)) return
      items.push({
        key: `d${d.id}`, type: 'dano', mensaje: `Nuevo reporte de daños: ${d.tipo_inmueble}`, ciudad: d.ciudad, at: d.fecha, ts: ts(d.fecha),
        detail: {
          titulo: `${d.tipo_inmueble} — ${d.direccion}`,
          detalle: d.descripcion || undefined,
          ubicacion: d.direccion,
          telefono: d.telefono_reportante,
          lat: d.lat, lng: d.lng,
          imagenes: d.imagen ? [d.imagen] : undefined,
          editable: { tipo: 'dano', id: d.id },
        },
      })
    })
    noticias.forEach(n => {
      if (!(n.ciudad === null || matchesCiudad(n.ciudad))) return
      items.push({ key: `i${n.id}`, type: 'noticia', mensaje: `Nueva noticia: ${n.titulo}`, ciudad: n.ciudad, at: n.fecha, ts: ts(n.fecha) })
    })
    eventos.forEach(e => {
      if (!matchesCiudad(e.ciudad)) return
      items.push({
        key: `ev${e.id}`, type: 'evento', mensaje: `Nuevo evento: ${e.titulo}`, ciudad: e.ciudad,
        at: e.fecha_inicio ?? new Date().toISOString(), ts: e.fecha_inicio ? Date.parse(e.fecha_inicio) : Date.now(),
        detail: {
          titulo: `${e.titulo}`,
          detalle: e.descripcion || undefined,
          ubicacion: e.direccion || undefined,
          telefono: e.punto?.telefono || undefined,
          lat: e.lat, lng: e.lng,
          imagenes: e.imagenes?.length ? e.imagenes : (e.punto?.imagen ? [e.punto.imagen] : undefined),
          editable: { tipo: 'evento', id: e.id },
        },
      })
    })

    zonasCo2.forEach(z => {
      if (z.zona !== 'zona_1' || z.ultima_lectura?.nivel !== 'alta') return
      items.push({
        key: `co2_${z.id}`,
        type: 'co2_alerta',
        mensaje: `Alerta CO₂ (${z.ultima_lectura.asimetria_pct.toFixed(1)}%): ${z.nombre}`,
        ciudad: z.ciudad,
        at: z.ultima_lectura.created_at,
        ts: ts(z.ultima_lectura.created_at),
        detail: {
          titulo: `${z.nombre}`,
          ubicacion: `${z.barrio ? z.barrio + ' · ' : ''}${z.ciudad}`,
          lat: z.lat,
          lng: z.lng,
          co2Id: z.id,
          co2: z,
        },
      })
    })

    // Solo los 3 registros más recientes en la actividad reciente
    return items.sort((a, b) => b.ts - a.ts || b.key.localeCompare(a.key)).slice(0, 3)
  }, [necesidades, ofrecimientos, danos, noticias, eventos, sectores, zonasCo2, ciudad])

  // Default map center by city
  const cityCenter: Record<string, [number, number]> = {
    'Colombia': [4.2, -74.0],
    'Manizales': [5.0703, -75.5138],
    'Riosucio': [5.4167, -75.7000],
    'Pereira': [4.8133, -75.6961],
    'Cali': [3.4516, -76.5320],
    'Quibdó': [5.6942, -76.6583],
    'Norte del Valle': [3.9000, -76.0000],
    'Armenia': [4.5339, -75.6811],
  }
  const center = cityCenter[ciudad] || [4.8133, -75.6961]
  const zoomForCiudad = isColombia ? 6 : 13

  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return
    const perf = mapPerformanceOptions()
    const map = L.map(mapRef.current, { zoomControl: false, ...perf.map }).setView(center, zoomForCiudad)
    // Zoom (+/-) al lado derecho
    L.control.zoom({ position: 'topright' }).addTo(map)
    addBaseLayer(map, {
      attribution: '© OpenStreetMap contributors',
      ...perf.tiles,
    })
    mapInstance.current = map
    setMapReady(true)
    return () => {
      map.remove()
      mapInstance.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Al cambiar la ciudad (o elegir "Colombia") recentra y re-zoom el mapa.
  useEffect(() => {
    if (!mapInstance.current) return
    const target = cityCenter[ciudad] || [4.8133, -75.6961]
    mapInstance.current.setView(target, isColombia ? 6 : 13)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ciudad])

  // «Dónde estoy»: punto azul con círculo de precisión, por encima de los marcadores.
  useEffect(() => {
    const map = mapInstance.current
    if (!map || !mapReady || !miPos) return
    const centro: [number, number] = [miPos.lat, miPos.lng]
    if (!map.getPane('miUbicacion')) {
      const panel = map.createPane('miUbicacion')
      panel.style.zIndex = '650'
      panel.style.pointerEvents = 'none'
    }
    const actual = miUbicacionRef.current
    if (actual && actual.map === map) {
      actual.punto.setLatLng(centro)
      actual.precision.setLatLng(centro).setRadius(miPos.precision ?? 30)
      return
    }
    const precision = L.circle(centro, { pane: 'miUbicacion', radius: miPos.precision ?? 30, color: '#2563eb', weight: 1, fillColor: '#2563eb', fillOpacity: 0.12, interactive: false }).addTo(map)
    const punto = L.circleMarker(centro, { pane: 'miUbicacion', radius: 8, color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(map)
    miUbicacionRef.current = { punto, precision, map }
  }, [miPos, mapReady])

  // «Ver en el mapa» de la alerta de cercanía: vuela al otro dispositivo y deja
  // un marcador rojo con un halo para ubicarlo a simple vista.
  useEffect(() => {
    if (!focusSos || !mapInstance.current) return
    const map = mapInstance.current
    map.setView([focusSos.lat, focusSos.lng], Math.max(map.getZoom(), 17), { animate: true })

    if (sosMarkerRef.current) {
      sosMarkerRef.current.remove()
      sosMarkerRef.current = null
    }
    const halo = L.circle([focusSos.lat, focusSos.lng], {
      radius: 45, color: '#d7263d', weight: 2, opacity: 0.55,
      fillColor: '#d7263d', fillOpacity: 0.12, interactive: false,
    })
    const pin = L.circleMarker([focusSos.lat, focusSos.lng], {
      radius: 12, color: '#ffffff', weight: 3, fillColor: '#d7263d', fillOpacity: 1,
    }).bindPopup('<strong>Dispositivo que pide ayuda</strong><br/>Está cerca de este punto.')
    sosMarkerRef.current = L.layerGroup([halo, pin]).addTo(map)
    pin.openPopup()
  }, [focusSos, mapReady])

  // Invalidate map size when the bottom sheet changes so tiles fill correctly
  useEffect(() => {
    if (mapInstance.current) {
      setTimeout(() => mapInstance.current?.invalidateSize(), 50)
    }
  }, [sheetState])

  const renderMarkers = useCallback(() => {
    if (!mapInstance.current) return
    detailRegistry.current = {}

    // — Sector markers (always shown)
    markersRef.current.forEach(m => m.remove())
    markersRef.current = []
    const curSectores = sectores.filter(s => matchesCiudad(s.ciudad) && s.estado === 'activo')
    curSectores.forEach(sector => {
      const estado = getSectorEstado(sector.id)
      const color = getStatusColor(estado)
      const ns = necesidades.filter(n => n.sector_id === sector.id && n.estado === 'requiere')
      // Necesidad principal (más urgente) para el ícono del marcador
      const prioridadOrder: Record<string, number> = { alta: 0, media: 1, baja: 2 }
      const primary = ns.slice().sort((a, b) => {
        const ua = a.responsable ? 1 : 0
        const ub = b.responsable ? 1 : 0
        if (ua !== ub) return ua - ub
        return (prioridadOrder[a.prioridad] ?? 1) - (prioridadOrder[b.prioridad] ?? 1)
      })[0]
      // Sin necesidades activas → sin marcador (se quitan los "sin reportes")
      if (!primary) return
      const emoji = needIcon(primary.tipo)
      const key = needKey(primary.tipo)
      if (!layers[key]) return
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:30px;height:30px;border-radius:50%;background:${color};border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#fff">${svgOf(emoji, 16, '#fff')}</div>`,
        iconSize: [30, 30], iconAnchor: [15, 15],
      })
      const marker = L.marker([sector.lat, sector.lng], { icon }).addTo(mapInstance.current)
      const contacto = sector.contactos[0]

      const statusBadge = estado === 'requiere'
        ? '<span style="background:var(--c-tint-1);color:var(--c-brand-text);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700">REQUIERE AYUDA</span>'
        : estado === 'en_proceso'
          ? '<span style="background:var(--c-tint-2);color:var(--c-brand-text);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700">EN PROCESO</span>'
          : estado === 'atendido'
            ? '<span style="background:var(--c-tint-1);color:var(--c-brand-text);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700">ATENDIDO</span>'
            : '<span style="background:var(--c-gray-bg);color:var(--c-muted);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700">⬜ SIN REPORTES</span>'

      const needsHtml = ns.length
        ? ns.slice(0, 4).map(n => {
          detailRegistry.current[`n${n.id}`] = {
            titulo: `${n.tipo}`,
            detalle: n.descripcion || undefined,
            ubicacion: sector.nombre,
            telefono: n.telefono_reporta,
            lat: sector.lat, lng: sector.lng,
            imagenes: n.imagen ? [n.imagen] : undefined,
            editable: { tipo: 'necesidad', id: n.id, sectorId: n.sector_id },
          }
          return `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--c-border-soft);gap:6px">
              <span style="font-size:12px;font-weight:600;color:var(--c-text);flex:1">${needIcon(n.tipo)} ${n.tipo}${n.cantidad ? ' — ' + n.cantidad : ''}</span>
              <span style="font-size:10px;font-weight:800;border-radius:999px;padding:2px 6px;flex-shrink:0;${n.estado === 'atendida' ? 'background:var(--c-tint-1);color:var(--c-brand-text)' : n.responsable ? 'background:var(--c-tint-2);color:var(--c-brand-text)' : 'background:var(--c-tint-1);color:var(--c-brand-text)'}">${n.estado === 'atendida' ? svg(CircleCheckBigIcon, 12) : n.responsable ? '<span class="dot dot-warn"></span>' : '<span class="dot dot-danger"></span>'}</span>
              <div style="display:flex;gap:4px;flex-shrink:0">
                ${!n.responsable && n.estado !== 'atendida' ? `<button onclick="window.__helpNeed('${n.id}')" style="background:#5b34c9;color:#fff;border:none;border-radius:5px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;font-family:Nunito,sans-serif">${svg(HandIcon)} Yo ayudo</button>` : '<span style="font-size:11px;color:var(--c-brand-text);white-space:nowrap">En proceso</span>'}
                <button onclick="window.__openDetail('n${n.id}')" style="background:var(--c-tint-2);color:var(--c-brand-text);border:none;border-radius:5px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;font-family:Nunito,sans-serif">Ver detalle</button>
              </div>
            </div>`
        }).join('')
          + (ns.length > 4 ? `<div style="font-size:12px;color:var(--c-brand-text);padding:4px 0">+${ns.length - 4} más...</div>` : '')
        : '<p style="font-size:12px;color:var(--c-muted);margin:4px 0">Sin necesidades activas</p>'

      marker.bindPopup(`
        <div style="min-width:210px;max-width:270px">
          <div style="margin-bottom:6px">${statusBadge}</div>
          <h4 style="margin:0 0 6px;font-size:15px;font-weight:700;color:var(--c-text)">${sector.nombre}</h4>
          ${contacto ? `<div style="background:var(--c-tint-3);border:1px solid #8b6cf0;border-radius:6px;padding:6px 8px;font-size:12px;margin-bottom:8px">${svg(PhoneIcon)} <strong>${contacto.nombre}</strong> · ${contacto.telefono}</div>` : ''}
          <div style="margin-bottom:4px;font-size:11px;font-weight:700;color:var(--c-subtle);text-transform:uppercase;letter-spacing:.5px">Necesidades activas</div>
          ${needsHtml}
        </div>
      `, { maxWidth: 290 })
      markersRef.current.push(marker)
    })

    // — Daño markers
    danoMarkersRef.current.forEach(m => m.remove())
    danoMarkersRef.current = []
    if (layers.danos) {
      const nivelColor: Record<string, string> = { leve: '#d99a00', moderado: '#ea580c', severo: '#d7263d', colapso: '#7a1020' }
      danos.filter(d => matchesCiudad(d.ciudad)).forEach(d => {
        const color = nivelColor[d.nivel_percibido] || 'var(--c-brand-text)'
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:26px;height:26px;border-radius:7px;background:${color};border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#fff">${svg(HouseIcon, 14, '#fff')}</div>`,
          iconSize: [26, 26], iconAnchor: [13, 13],
        })
        const mk = L.marker([d.lat, d.lng], { icon }).addTo(mapInstance.current)
        detailRegistry.current[`d${d.id}`] = {
          titulo: `${d.tipo_inmueble} — ${d.direccion}`,
          detalle: d.descripcion || undefined,
          ubicacion: d.direccion,
          telefono: d.telefono_reportante,
          lat: d.lat, lng: d.lng,
          imagenes: d.imagen ? [d.imagen] : undefined,
          editable: { tipo: 'dano', id: d.id },
        }
        mk.bindPopup(`
          <div style="min-width:180px">
            <span style="background:var(--c-tint-1);color:var(--c-brand-text);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700">${svg(HouseIcon)} ${d.nivel_percibido.toUpperCase()}</span>
            <span style="font-size:10px;font-weight:800;border-radius:999px;padding:2px 6px;margin-left:4px;${d.estado === 'pendiente' ? 'background:var(--c-tint-1);color:var(--c-brand-text)' : d.estado === 'visita_programada' ? 'background:var(--c-tint-2);color:var(--c-brand-text)' : 'background:var(--c-tint-1);color:var(--c-brand-text)'}">${d.estado === 'pendiente' ? 'Pendiente' : d.estado === 'visita_programada' ? 'Visita' : 'Visitado'}</span>
            <h4 style="margin:6px 0 4px;font-size:14px;font-weight:700">${d.tipo_inmueble}</h4>
            <p style="font-size:12px;color:var(--c-muted);margin:0 0 4px">${svg(MapPinIcon)} ${d.direccion}</p>
            <p style="font-size:12px;color:var(--c-muted);margin:0 0 8px">${d.descripcion}</p>
            <button onclick="window.__openDetail('d${d.id}')" style="width:100%;background:var(--c-tint-2);color:var(--c-brand-text);border:none;border-radius:6px;padding:6px;font-size:12px;font-weight:700;cursor:pointer;font-family:Nunito,sans-serif">${svg(EyeIcon)} Ver detalle</button>
          </div>
        `)
        danoMarkersRef.current.push(mk)
      })
    }

    // — Puntos de apoyo: marcador con la imagen guardada
    puntoMarkersRef.current.forEach(m => m.remove())
    puntoMarkersRef.current = []
    if (layers.puntos) {
      puntosApoyo.filter(p => matchesCiudad(p.ciudad)).forEach(p => {
        const img = p.imagen
        const emoji = ICONO_PUNTO_APOYO[p.tipo] ?? '🏪'
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:38px;height:38px;border-radius:50%;overflow:hidden;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);background:${p.color} url('${img}') center/cover no-repeat;display:flex;align-items:center;justify-content:center;font-size:16px">${img ? '' : svgOf(emoji, 18, '#fff')}</div>`,
          iconSize: [38, 38], iconAnchor: [19, 19],
        })
        const mk = L.marker([p.lat, p.lng], { icon }).addTo(mapInstance.current)
        detailRegistry.current[`p${p.id}`] = {
          titulo: `${p.nombre}`,
          detalle: `${p.tipo} · teléfono ${p.telefono || 'no registrado'}`,
          ubicacion: p.direccion,
          telefono: p.telefono || undefined,
          lat: p.lat, lng: p.lng,
          imagenes: p.imagen ? [p.imagen] : undefined,
          ayuda: { tabla: 'puntos_apoyo', id: p.id },
        }
        mk.bindPopup(`
          <div style="min-width:200px">
            <span style="background:var(--c-tint-1);color:var(--c-brand-text);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;display:inline-flex;align-items:center;gap:4px">${svgOf(emoji)} ${p.tipo}</span>
            ${img && !isSaverOn() ? `<img src="${img}" alt="${p.nombre}" style="width:100%;height:110px;object-fit:cover;border-radius:8px;margin:6px 0" />` : ''}
            <h4 style="margin:6px 0 4px;font-size:14px;font-weight:700">${p.nombre}</h4>
            <p style="font-size:12px;color:var(--c-muted);margin:0 0 4px">${svg(MapPinIcon)} ${p.direccion}</p>
            ${p.telefono ? `<p style="font-size:12px;margin:0 0 8px">${svg(PhoneIcon)} ${p.telefono}</p>` : ''}
            <button onclick="window.__openDetail('p${p.id}')" style="width:100%;background:var(--c-tint-2);color:var(--c-brand-text);border:none;border-radius:6px;padding:6px;font-size:12px;font-weight:700;cursor:pointer;font-family:Nunito,sans-serif">${svg(EyeIcon)} Ver detalle</button>
          </div>
        `)
        puntoMarkersRef.current.push(mk)
      })
    }

    // — Eventos vigentes: marcador pulsante con el color del punto de apoyo
    eventoMarkersRef.current.forEach(m => m.remove())
    eventoMarkersRef.current = []
    if (layers.eventos) {
      const now = Date.now()
      const vigentes = eventos.filter(e => {
        if (!matchesCiudad(e.ciudad) || !e.activo) return false
        const ini = e.fecha_inicio ? new Date(e.fecha_inicio).getTime() : 0
        const fin = e.fecha_fin ? new Date(e.fecha_fin).getTime() : Infinity
        return now >= ini && now <= fin
      })
      vigentes.forEach(e => {
        const color = e.punto?.color ?? 'var(--c-brand-text)'
        const img = e.punto?.imagen ?? ''
        const icon = L.divIcon({
          className: '',
          html: `
            <div class="evt-marker" style="--evc:${color}">
              <span class="evt-ping"></span>
              <div class="evt-core"${img ? ` style="background-image:url('${img}')"` : ''}>
                <span class="evt-badge">${svg(CalendarIcon)}</span>
              </div>
            </div>`,
          iconSize: [34, 34], iconAnchor: [17, 17],
        })
        const mk = L.marker([e.lat, e.lng], { icon }).addTo(mapInstance.current)
        detailRegistry.current[`ev${e.id}`] = {
          titulo: `${e.titulo}`,
          detalle: e.descripcion || undefined,
          ubicacion: e.direccion || undefined,
          telefono: e.punto?.telefono || undefined,
          lat: e.lat, lng: e.lng,
          imagenes: e.imagenes?.length ? e.imagenes : (e.punto?.imagen ? [e.punto.imagen] : undefined),
          editable: { tipo: 'evento', id: e.id },
        }
        mk.bindPopup(`
          <div style="min-width:190px">
            <span style="background:var(--c-tint-1);color:var(--c-brand-text);padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700">${svg(CalendarIcon)} EVENTO ACTIVO</span>
            <h4 style="margin:6px 0 4px;font-size:14px;font-weight:700">${e.titulo}</h4>
            <p style="font-size:12px;color:var(--c-muted);margin:0 0 4px">${svg(StoreIcon)} ${e.punto?.nombre ?? 'Punto de apoyo'}</p>
            ${e.direccion ? `<p style="font-size:12px;color:var(--c-muted);margin:0 0 4px">${svg(MapPinIcon)} ${e.direccion}</p>` : ''}
            ${e.descripcion ? `<p style="font-size:12px;color:var(--c-muted);margin:0 0 8px">${e.descripcion}</p>` : ''}
            <button onclick="window.__openDetail('ev${e.id}')" style="width:100%;background:var(--c-tint-2);color:var(--c-brand-text);border:none;border-radius:6px;padding:6px;font-size:12px;font-weight:700;cursor:pointer;font-family:Nunito,sans-serif">${svg(EyeIcon)} Ver detalle</button>
          </div>
        `)
        eventoMarkersRef.current.push(mk)
      })
    }

    // — Zonas afectadas por CO₂ (Patente UNAL NC2022-0005468: asimetría ionosférica)
    co2MarkersRef.current.forEach(m => m.remove())
    co2MarkersRef.current = []
    if (layers.co2) {
      zonasCo2.filter(z => matchesCiudad(z.ciudad)).forEach(z => {
        const meta = co2Meta(z)
        const l = z.ultima_lectura

        const circle = L.circle([z.lat, z.lng], {
          radius: z.radio_m,
          color: meta.color,
          weight: meta.isRef ? 1.5 : meta.nivel === 'alta' ? 2.5 : 1.8,
          dashArray: meta.isRef ? '6 4' : undefined,
          fillColor: meta.fillColor,
          fillOpacity: meta.fillOpacity,
        }).addTo(mapInstance.current)
        co2MarkersRef.current.push(circle)

        const icon = L.divIcon({
          className: '',
          html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${meta.badgeBg};color:${meta.badgeText};border:1.5px solid #fff;border-radius:3px;padding:2px 6px;font-size:10.5px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);font-family:Work Sans,Nunito,sans-serif">${svgOf(meta.isRef ? '🌲' : '🌫️', 12)} ${meta.shortBadge}</div>`,
          iconSize: [86, 22],
          iconAnchor: [43, 11],
        })
        const mk = L.marker([z.lat, z.lng], { icon }).addTo(mapInstance.current)
        detailRegistry.current[`co2_${z.id}`] = {
          titulo: `${z.nombre}`,
          ubicacion: `${z.barrio ? z.barrio + ' · ' : ''}${z.ciudad}`,
          lat: z.lat,
          lng: z.lng,
          co2Id: z.id,
          co2: z,
        }
        mk.bindPopup(`
          <div style="min-width:225px;font-family:Nunito,sans-serif">
            <div style="font-size:10px;font-weight:800;letter-spacing:.05em;color:${meta.color};margin-bottom:4px">${meta.estadoLabel}</div>
            <h4 style="margin:0 0 6px;font-size:14px;font-weight:800;color:var(--c-text)">${z.nombre}</h4>
            ${l ? `
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--c-gray-bg-2);border:1px solid var(--c-border);border-radius:4px;padding:7px 8px;margin-bottom:8px;font-variant-numeric:tabular-nums">
                <div><div style="font-size:10px;color:var(--c-muted)">Asimetría Aₙₑ</div><div style="font-size:14px;font-weight:800;color:${meta.color}">${l.asimetria_pct.toFixed(2)} %</div></div>
                <div><div style="font-size:10px;color:var(--c-muted)">Corte f₀</div><div style="font-size:14px;font-weight:800;color:var(--c-text)">${l.f0_mhz.toFixed(2)} MHz</div></div>
                <div><div style="font-size:10px;color:var(--c-muted)">Nₑ Zona</div><div style="font-size:12px;font-weight:700;color:var(--c-text)">${l.ne_zona.toFixed(2)}</div></div>
                <div><div style="font-size:10px;color:var(--c-muted)">Nₑ Ref (Z2)</div><div style="font-size:12px;font-weight:700;color:var(--c-text)">${l.ne_referencia.toFixed(2)}</div></div>
              </div>
              <div style="font-size:10.5px;color:var(--c-muted);margin-bottom:8px">Patente NC2022-0005468 · ${l.origen === 'hardware' ? 'Hardware IoT UNAL' : 'Telemetría simulada continua'}</div>
            ` : '<p style="font-size:12px;color:var(--c-muted);margin:0 0 8px">Sin lecturas todavía.</p>'}
            <button onclick="window.__openDetail('co2_${z.id}')" style="width:100%;background:${meta.badgeBg};color:#fff;border:none;border-radius:4px;padding:6px 8px;font-size:12px;font-weight:700;cursor:pointer;font-family:Nunito,sans-serif">Ver telemetría completa</button>
          </div>
        `, { maxWidth: 280 })
        co2MarkersRef.current.push(mk)
      })
    }
  }, [sectores, necesidades, puntosApoyo, eventos, mascotas, danos, zonasCo2, ciudad, getSectorEstado, layers])

  useEffect(() => {
    renderMarkers()
  }, [renderMarkers])

  // Wire global callbacks for popup buttons
  useEffect(() => {
    (window as any).__helpNeed = (needId: string) => {
      const n = necesidades.find(x => x.id === Number(needId))
      setHelpTarget({ tabla: 'necesidades', id: Number(needId), titulo: n?.tipo ?? 'Necesidad' })
      if (mapInstance.current) mapInstance.current.closePopup()
    }
    ;(window as any).__openDetail = (key: string) => openDetailRef.current(key)
    return () => {
      delete (window as any).__helpNeed
      delete (window as any).__openDetail
    }
  }, [])

  // Auto-refresh every 30s
  useEffect(() => {
    const interval = setInterval(() => renderMarkers(), 30000)
    return () => clearInterval(interval)
  }, [renderMarkers])

  /** Aplica el punto elegido en el mini-mapa: coordenadas + dirección por geocodificación inversa. */
  const applyMiniPoint = (lat: number, lng: number) => {
    setPickedLatLng({ lat, lng })
    // Mantén el mini-mapa abierto para que el usuario pueda seguir ajustando
    // el marcador y ver la sincronización en ambos sentidos.
    reverseGeocode(lat, lng).then(addr => {
      if (addr) setRForm(p => ({ ...p, nombre: addr }))
    })
  }

  /** Al editar la dirección, actualiza las coordenadas del marcador (geocodificación con retardo). */
  const onReportAddressChange = (v: string) => {
    setRForm(p => ({ ...p, nombre: v }))
    if (geoAddrTimer.current) clearTimeout(geoAddrTimer.current)
    if (v.trim().length < 5) return
    geoAddrTimer.current = window.setTimeout(async () => {
      const punto = await geocodificar(v, ciudad)
      if (punto) setPickedLatLng(punto)
    }, 900)
  }

  /**
   * Cuenta un intento fallido de obtener la ubicación. Al llegar a 3
   * muestra el modal de aviso sobre el permiso del navegador.
   */
  const registerLocationFailure = () => {
    locationAttemptsRef.current += 1
    setLocationAttempts(locationAttemptsRef.current)
    if (locationAttemptsRef.current >= 3) setShowLocationWarning(true)
  }

  /**
   * Obtiene la ubicación pidiéndosela directamente al navegador (sin confirm
   * propio: el prompt nativo ES el permiso). En éxito rellena coordenadas +
   * dirección y, si `openOnSuccess`, abre el modal de reporte.
   * Tras 3 fallos seguidos muestra un modal de aviso sobre el permiso.
   */
  const geolocate = (openOnSuccess = false) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      registerLocationFailure()
      return
    }

    const onOk = (pos: GeolocationPosition) => {
      setBuscandoUbicacion(false)
      locationAttemptsRef.current = 0
      setLocationAttempts(0)
      const lat = pos.coords.latitude
      const lng = pos.coords.longitude
      setPickedLatLng({ lat, lng })
      setRForm(p => (p.nombre.trim() ? p : { ...p, nombre: 'Obteniendo dirección...' }))
      reverseGeocode(lat, lng).then(addr => {
        setRForm(p => (p.nombre === 'Obteniendo dirección...' ? { ...p, nombre: addr ?? '' } : p))
      })
      if (openOnSuccess) setShowReportModal(true)
    }

    const opts: PositionOptions = { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    // Llamamos siempre a getCurrentPosition: el navegador es quien decide si
    // muestra el prompt, devuelve la posición (ya autorizado) o llama al error
    // (cancelado/denegado). Así vuelve a preguntar tras un "Cancelar" previo.
    setBuscandoUbicacion(true)
    navigator.geolocation.getCurrentPosition(onOk, () => { setBuscandoUbicacion(false); registerLocationFailure() }, opts)
  }

  /**
   * NECESITO AYUDA: el formulario abre YA (en una emergencia no se espera al GPS, que puede
   * tardar hasta 12 s); la ubicación llega mientras la persona escribe y mueve el pin.
   */
  const handleNecesitoAyuda = () => {
    setShowReportModal(true)
    geolocate(false)
  }

  const submitReport = async () => {
    if (!rForm.detalles.trim()) { alert('La descripción es obligatoria'); return }
    if (!rForm.contactoTel.trim()) { alert('Tu teléfono es obligatorio'); return }
    const direccion = rForm.nombre.trim()
    if (!pickedLatLng && !direccion) {
      alert('Necesitamos una ubicación o una dirección: usa "Usar mi ubicación", el botón "" junto a la dirección o escribe la dirección manualmente.')
      return
    }

    const tipoAyuda = rForm.tipoAyuda || 'Otro'
    const tel = rForm.contactoTel.trim()
    const desc = rForm.detalles.trim()

    // Si no se pudo obtener la ubicación, usa el centro de la ciudad actual
    // para que el reporte quede geolocalizado y pueda localizarse en el mapa.
    const fallback = cityCenter[ciudad] || cityCenter.Manizales
    const coords = pickedLatLng || { lat: fallback[0], lng: fallback[1] }
    const resetForm = () => setRForm({ nombre: '', detalles: '', contactoTel: '', imagen: null, tipoAyuda: 'Otro' })

    // 🐾 Mascotas perdidas → se guarda como mascota (tiene su propio tab y marcadores).
    if (tipoAyuda === 'Mascotas perdidas') {
      const pin = await addMascota({
        ciudad,
        nombre: '',
        tipo_animal: 'No especificado',
        senas: desc,
        imagen: rForm.imagen,
        lat: coords.lat, lng: coords.lng,
        lugar_visto: direccion || 'Ubicación en el mapa',
        fecha_visto: new Date().toISOString(),
        estado: 'perdido',
        nombre_reporta: 'Persona que reporta',
        telefono_reporta: tel,
        avistado_por: null,
      })
      if (!pin) return
      setShowReportModal(false)
      setRadicadoResult(null)
      setPinResult(pin)
      resetForm()
      return
    }

    // 🏚️ Daños → se guarda como reporte de daños (tab de daños, con radicado).
    if (tipoAyuda === 'Daños') {
      const radicado = await addDano({
        ciudad,
        tipo_inmueble: 'No especificado',
        direccion: direccion || 'Reporte de daños',
        lat: coords.lat, lng: coords.lng,
        habitado: 'si',
        nivel_percibido: 'moderado',
        descripcion: desc,
        imagen: rForm.imagen,
        estado: 'pendiente',
        nombre_reportante: 'Persona que reporta',
        telefono_reportante: tel,
        cedula: null,
        fecha: new Date().toISOString(),
        fecha_visita: null,
        resultado_visita: null,
        notas_admin: null,
      })
      if (!radicado) return
      setShowReportModal(false)
      setPinResult(null)
      setRadicadoResult(radicado)
      resetForm()
      return
    }

    // Resto de tipos (necesidades y puntos de apoyo) → sector + necesidad.
    const sector = await addSector({
      ciudad,
      nombre: direccion || 'Reporte de ayuda',
      barrio: '',
      lat: coords.lat, lng: coords.lng,
      descripcion: desc, nivel_afectacion: 'leve', estado: 'activo',
      contactos: [{ id: 0, nombre: 'Persona que reporta', telefono: tel, rol: 'Coordinador' }]
    })
    if (!sector) return
    const pin = await addNecesidad({
      sector_id: sector.id, tipo: tipoAyuda, descripcion: desc,
      cantidad: '', prioridad: 'alta', estado: 'requiere',
      responsable: null, reportado_por: 'Persona que reporta',
      telefono_reporta: tel, fecha: new Date().toISOString(), imagen: rForm.imagen
    })
    if (!pin) return
    setShowReportModal(false)
    setRadicadoResult(null)
    setPinResult(pin)
    resetForm()
  }

  const submitNeed = async () => {
    if (!showNeedModal) return
    if (!nForm.reportado_por.trim()) { alert('Tu nombre es obligatorio'); return }
    if (!nForm.telefono.trim()) { alert('Tu teléfono es obligatorio'); return }
    const pin = await addNecesidad({
      sector_id: showNeedModal, tipo: nForm.tipo, descripcion: nForm.detalles,
      cantidad: nForm.cantidad, prioridad: nForm.prioridad, estado: 'requiere',
      responsable: null, reportado_por: nForm.reportado_por,
      telefono_reporta: nForm.telefono, fecha: new Date().toISOString(), imagen: nForm.imagen
    })
    if (!pin) return
    setShowNeedModal(null)
    setPinResult(pin)
  }

  const submitHelp = async () => {
    if (!helpTarget) return
    const esPunto = hForm.tipo === 'punto'
    if (esPunto) {
      if (!hForm.puntoPin.trim()) { alert('Ingresa el PIN del punto de apoyo'); return }
    } else {
      if (!hForm.nombre.trim()) { alert('Tu nombre es obligatorio'); return }
      if (!hForm.telefono.trim()) { alert('Tu teléfono es obligatorio'); return }
    }
    const r = await registrarVoluntario({
      tabla: helpTarget.tabla, registro_id: helpTarget.id,
      nombre: hForm.nombre.trim(), telefono: hForm.telefono.trim(),
      tipo: hForm.tipo, punto_pin: hForm.puntoPin.trim(),
    })
    if (!r) return
    setHelpTarget(null)
    setHForm({ nombre: '', telefono: '', tipo: 'persona', puntoPin: '' })
    showToast(esPunto
      ? 'El punto de apoyo quedó a cargo del reporte (estado: En proceso).'
      : '¡Gracias! Quedaste registrado como voluntario y el reporte cambió de estado.')
    // Refresca la lista de voluntarios del detalle abierto
    if (detailItem) {
      const tabla = detailItem.ayuda?.tabla ?? (detailItem.editable ? tablaDeTipo[detailItem.editable.tipo] : null)
      const id = detailItem.ayuda?.id ?? detailItem.editable?.id
      if (tabla && id) listVoluntarios(tabla, id).then(setDetailHelpers).catch(() => setDetailHelpers([]))
    }
  }

  const submitEvidencia = async () => {
    if (!evidenciaModal) return
    if (!evForm.imagen) { alert('Adjunta una imagen de evidencia'); return }
    if (!evForm.descripcion.trim()) { alert('La descripción de la evidencia es obligatoria'); return }
    if (!evForm.pin.trim()) { alert('Ingresa el código de edición (PIN del reporte, del punto de apoyo o llave de admin)'); return }
    const url = evForm.imagen.startsWith('data:') ? (await uploadImage(evForm.imagen)).path : evForm.imagen
    const r = await updateNecesidad(evidenciaModal.id, {
      evidencias: [...evidenciaModal.actuales, { url, descripcion: evForm.descripcion.trim() }],
      pin: evForm.pin.trim(),
    })
    if (!r) return
    setEvidenciaModal(null)
    setEvForm({ imagen: null, descripcion: '', pin: '' })
    showToast('Evidencia adjuntada al reporte.')
  }

  const submitUpdate = async () => {
    if (!showUpdateModal) return
    const need = necesidades.find(n => n.id === showUpdateModal)
    if (!need) return
    if (!uForm.pin.trim()) { alert('Ingresa el código de 4 dígitos que se te dio al publicar.'); return }
    const r = await updateNecesidad(showUpdateModal, {
      cantidad: uForm.cantidad || need.cantidad,
      prioridad: uForm.prioridad,
      descripcion: uForm.detalles || need.descripcion,
      estado: uForm.estado,
      imagen: uForm.imagen || need.imagen,
      pin: uForm.pin.trim(),
    })
    if (!r) return
    setShowUpdateModal(null)
    showToast('Necesidad actualizada correctamente.')
  }

  // ── Editar / eliminar reporte propio (PIN o radicado) ──
  const openEdit = (e: { tipo: string; id: number; sectorId?: number }) => {
    const d = detailItem ?? {}
    const live = liveItem as any
    const actual = e.tipo === 'evento' ? (live?.activo ? 'activo' : 'inactivo') : live?.estado
    const opts = ESTADOS_OPCIONES[e.tipo]
    setEditForm({
      pin: '',
      direccion: d.ubicacion ?? '',
      descripcion: d.detalle ?? '',
      imagen: d.imagenes?.[0] ?? null,
      estado: opts && opts.some(o => o.value === actual) ? actual : (opts?.[0]?.value ?? ''),
    })
    setEditReport({ ...e, titulo: d.titulo ?? '' })
    setEditStep('pin')
    setEditEsPunto(false)
  }

  const openDelete = (e: { tipo: string; id: number }) => {
    setDeletePin('')
    setDeleteReport({ ...e, titulo: detailItem?.titulo ?? '' })
  }

  /** Pide el código antes de mostrar el formulario de edición. */
  const continuarEdit = async () => {
    if (!editReport) return
    const pin = editForm.pin.trim()
    if (!pin) {
      alert(editReport.tipo === 'dano'
        ? 'Ingresa el número de radicado para poder editar.'
        : 'Ingresa el código de 4 dígitos que se te dio al publicar.')
      return
    }
    if (editReport.tipo === 'necesidad') {
      try {
        const res = await validarEdicionNecesidad(editReport.id, pin)
        if (!res.ok) { alert('El código de edición es incorrecto.'); return }
        // Si el código es el PIN del punto de apoyo asociado, la edición queda
        // restringida a cambiar el estado y adjuntar evidencias.
        setEditEsPunto(res.es_punto)
      } catch {
        setEditEsPunto(false)
      }
    } else {
      setEditEsPunto(false)
    }
    setEditStep('form')
  }

  const submitEditReport = async () => {
    if (!editReport) return
    const codigo = editForm.pin.trim()
    if (!codigo) {
      alert(editReport.tipo === 'dano'
        ? 'Ingresa el número de radicado para poder editar.'
        : 'Ingresa el código de 4 dígitos que se te dio al publicar.')
      return
    }

    // Sube la imagen a Cloudinary si el usuario eligió una nueva
    let imagen: string | undefined
    if (editForm.imagen) {
      imagen = editForm.imagen.startsWith('data:')
        ? (await uploadImage(editForm.imagen)).path
        : editForm.imagen
    }

    let r: unknown
    if (editReport.tipo === 'necesidad') {
      // El punto de apoyo asociado solo puede cambiar el estado (no nombre/descripción).
      const body: Record<string, unknown> = { estado: (editForm.estado || undefined) as any, pin: codigo }
      if (!editEsPunto) {
        body.descripcion = editForm.descripcion || undefined
        body.imagen = imagen
        body.direccion_sector = editForm.direccion || undefined
      }
      r = await updateNecesidad(editReport.id, body)
    } else if (editReport.tipo === 'ofrecimiento') {
      r = await updateOfrecimiento(editReport.id, {
        descripcion: editForm.descripcion || undefined,
        imagen,
        estado: (editForm.estado || undefined) as any,
        pin: codigo,
      })
    } else if (editReport.tipo === 'mascota') {
      r = await updateMascota(editReport.id, {
        lugar_visto: editForm.direccion || undefined,
        senas: editForm.descripcion || undefined,
        imagen,
        estado: (editForm.estado || undefined) as any,
        pin: codigo,
      })
    } else if (editReport.tipo === 'vivienda') {
      r = await updateVivienda(editReport.id, {
        sector_referencia: editForm.direccion || undefined,
        descripcion: editForm.descripcion || undefined,
        imagen,
        estado: (editForm.estado || undefined) as any,
        pin: codigo,
      })
    } else if (editReport.tipo === 'evento') {
      r = await updateEvento(editReport.id, {
        direccion: editForm.direccion || undefined,
        descripcion: editForm.descripcion || undefined,
        activo: editForm.estado ? editForm.estado === 'activo' : undefined,
        pin: codigo,
      })
    } else {
      r = await editarDano(editReport.id, {
        radicado: codigo,
        direccion: editForm.direccion || undefined,
        descripcion: editForm.descripcion || undefined,
        imagen,
        estado: editForm.estado || undefined,
      })
    }
    if (!r) return
    setEditReport(null)
    setDetailItem(null)
    showToast('Reporte actualizado.')
  }

  const submitDeleteReport = async () => {
    if (!deleteReport) return
    const codigo = deletePin.trim()
    if (!codigo) {
      alert(deleteReport.tipo === 'dano'
        ? 'Ingresa el número de radicado para poder eliminar.'
        : 'Ingresa el código de 4 dígitos que se te dio al publicar.')
      return
    }
    let r: unknown
    if (deleteReport.tipo === 'necesidad') r = await eliminarNecesidad(deleteReport.id, codigo)
    else if (deleteReport.tipo === 'ofrecimiento') r = await eliminarOfrecimiento(deleteReport.id, codigo)
    else if (deleteReport.tipo === 'mascota') r = await eliminarMascota(deleteReport.id, codigo)
    else if (deleteReport.tipo === 'vivienda') r = await eliminarVivienda(deleteReport.id, codigo)
    else if (deleteReport.tipo === 'evento') r = await eliminarEvento(deleteReport.id, codigo)
    else r = await eliminarDano(deleteReport.id, codigo)
    if (!r) return
    setDeleteReport(null)
    setDetailItem(null)
    showToast('Reporte eliminado. La modificación quedó registrada en la auditoría.')
  }

  const centerOnSector = (sectorId: number) => {
    const s = sectores.find(x => x.id === sectorId)
    if (!s || !mapInstance.current) return
    mapInstance.current.setView([s.lat, s.lng], 15)
    const marker = markersRef.current[ciudadSectores.indexOf(s)]
    if (marker) marker.openPopup()
  }

  const centerOn = (lat: number, lng: number) => {
    if (!mapInstance.current) return
    setReportesModalOpen(false)
    mapInstance.current.setView([lat, lng], 15)
    if (sheetState === 'full') setSheetState('peek')
  }

  /** Normaliza un teléfono para el enlace wa.me (código de país +57). */
  const waNumber = (tel?: string | null) => {
    const d = (tel || '').replace(/\D/g, '')
    if (d.length === 10) return `57${d}`
    if (d.startsWith('57') && d.length === 12) return d
    return d
  }

  /** Abre el detalle de un reporte y centra el mapa en su ubicación (si tiene). */
  const openDetail = (item: { titulo: string; detalle?: string; ubicacion?: string; telefono?: string; lat?: number; lng?: number; imagenes?: string[]; editable?: { tipo: string; id: number; sectorId?: number }; co2Id?: number; co2?: ZonaCo2 }) => {
    setReportesModalOpen(false)
    setNotifModalOpen(false)
    setDetailItem(item)
    if (item.lat != null && item.lng != null && mapInstance.current) {
      mapInstance.current.setView([item.lat, item.lng], 15)
      if (sheetState === 'full') setSheetState('peek')
    }
  }

  // Mantiene el callback de los popups apuntando al openDetail más reciente
  useEffect(() => {
    openDetailRef.current = (key: string) => {
      const item = detailRegistry.current[key]
      if (item) {
        if (mapInstance.current) mapInstance.current.closePopup()
        openDetail(item)
      }
    }
  })

  // Carga la lista de voluntarios del detalle abierto
  useEffect(() => {
    const tabla = detailItem?.ayuda?.tabla ?? (detailItem?.editable ? tablaDeTipo[detailItem.editable.tipo] : null)
    const id = detailItem?.ayuda?.id ?? detailItem?.editable?.id
    if (!tabla || !id) { setDetailHelpers([]); return }
    listVoluntarios(tabla, id).then(setDetailHelpers).catch(() => setDetailHelpers([]))
  }, [detailItem])

  // Objeto vivo del reporte abierto (se refresca solo tras cada actualización SSE)
  const liveItem = useMemo(() => {
    if (!detailItem) return null
    const e = detailItem.editable ?? (detailItem.ayuda ? { tipo: 'punto', id: detailItem.ayuda.id } : null)
    if (!e) return null
    const list = e.tipo === 'necesidad' ? necesidades : e.tipo === 'ofrecimiento' ? ofrecimientos : e.tipo === 'mascota' ? mascotas : e.tipo === 'vivienda' ? viviendas : e.tipo === 'dano' ? danos : e.tipo === 'evento' ? eventos : e.tipo === 'punto' ? puntosApoyo : []
    return list.find(x => x.id === e.id) ?? null
  }, [detailItem, necesidades, ofrecimientos, mascotas, viviendas, danos, eventos, puntosApoyo])

  // 🔍 Búsqueda con retardo (300ms) mientras se escribe
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const q = searchQ.trim()
    if (q.length < 3) { setSearchResults([]); return }
    searchTimer.current = window.setTimeout(() => {
      buscarReportes(q).then(setSearchResults).catch(() => setSearchResults([]))
    }, 300)
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current) }
  }, [searchQ])

  /** Abre un resultado del buscador: centra el mapa y muestra el detalle. */
  const openSearchResult = (r: any) => {
    if (r.lat != null && r.lng != null && mapInstance.current) {
      mapInstance.current.setView([r.lat, r.lng], 15)
      if (sheetState === 'full') setSheetState('peek')
    }
    const payload: any = {
      titulo: `${r.titulo}`,
      detalle: r.detalle || undefined,
      ubicacion: r.coincidencia === 'pin' ? `Coincidencia por PIN · ${r.ciudad}` : r.coincidencia === 'texto' ? `Coincidencia por descripción · ${r.ciudad}` : `Coincidencia por teléfono · ${r.ciudad}`,
      telefono: r.telefono || undefined,
      lat: r.lat ?? undefined, lng: r.lng ?? undefined,
      imagenes: r.imagen ? [r.imagen] : undefined,
    }
    if (r.tipo === 'punto') payload.ayuda = { tabla: 'puntos_apoyo', id: r.id }
    else payload.editable = { tipo: r.tipo, id: r.id }
    openDetail(payload)
    setSearchOpen(false)
  }

  const timeAgo = (iso: string) => {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
    if (s < 60) return 'ahora'
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`
    return `hace ${Math.max(1, Math.floor(s / 86400))} d`
  }

  const NOTIF_ICONS: Record<string, string> = {
    sector: '📍', necesidad: '🆘', ofrecimiento: '🤝', mascota: '🐾',
    noticia: '📰', vivienda: '🏠', dano: '🏚️', centro: '📦', punto_apoyo: '🏪', co2_alerta: '🌫️',
  }

  // Ítem de reporte pendiente reutilizable (notificaciones + centro de reportes)
  const renderPendingItem = (n: Necesidad) => {
    const sector = sectores.find(s => s.id === n.sector_id)
    return (
      <div key={n.id} onClick={() => openDetail({
        titulo: `${n.tipo}`,
        detalle: n.descripcion || undefined,
        ubicacion: sector?.nombre,
        telefono: n.telefono_reporta,
        lat: sector?.lat, lng: sector?.lng,
        imagenes: n.imagen ? [n.imagen] : undefined,
        editable: { tipo: 'necesidad', id: n.id, sectorId: n.sector_id },
      })} style={{ display: 'flex', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--c-border-soft)', alignItems: 'flex-start', cursor: 'pointer' }}>
        <span style={{ fontSize: 15 }}><LifeBuoyIcon className="ico" size="1em" aria-hidden /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 12.5, fontWeight: 700, color: 'var(--c-text)' }}>{needIcon(n.tipo)} {n.tipo}{n.cantidad ? ` — ${n.cantidad}` : ''}</p>
          <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-subtle)' }}><MapPinIcon className="ico" size="1em" aria-hidden /> {sector?.nombre ?? 'Sector'}{textoCercania(n.sector_id) ? ` · ${textoCercania(n.sector_id)}` : ''}{n.fecha ? ` · ${timeAgo(n.fecha)}` : ''}</p>
        </div>
        <span className="tag tag-red" style={{ fontSize: 9, flexShrink: 0 }}>PENDIENTE</span>
      </div>
    )
  }

  // Chips de filtro reutilizables dentro de cada sección del panel
  const Chips = ({ options, value, onChange }: { options: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) => (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0 6px' }}>
      {options.map(o => (
        <button key={o.id} className={`chip ${value === o.id ? 'active' : ''}`} style={{ fontSize: 11 }}
          onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  )

  // Encabezado colapsable (dropdown) de cada sección del centro de reportes
  const ReportSection = ({ id, icon, title, count, badge, children }: { id: string; icon: string; title: string; count: number; badge?: React.ReactNode; children: React.ReactNode }) => {
    const open = openSection === id
    return (
      <div style={{ borderBottom: '1px solid var(--c-border-soft)' }}>
        <button
          onClick={() => setOpenSection(prev => {
            const next = prev === id ? null : id
            if (next === 'actividad') markAllRead()
            return next
          })}
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'Nunito, sans-serif', textAlign: 'left' }}
        >
          <span style={{ fontSize: 16, display: 'inline-flex', color: 'var(--c-brand-text)' }}><Emo e={icon} /></span>
          <span style={{ flex: 1, fontWeight: 700, fontSize: 13.5, color: 'var(--c-text)' }}>{title}</span>
          {badge}
          <span style={{ color: 'var(--c-subtle)', fontSize: 12, fontWeight: 700 }}>{count}</span>
          <span style={{ color: 'var(--c-subtle)', fontSize: 11, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s', display: 'inline-block' }}>▼</span>
        </button>
        {open && <div style={{ padding: '0 16px 12px' }}>{children}</div>}
      </div>
    )
  }

  // ── Centro de reportes: actividad + secciones por entidad ──
  // `conFiltro`: la barra de filtros por estado solo se muestra en el popup de
  // reportes (modal), no en el panel lateral izquierdo / bottom sheet.
  const ReportesPanel = ({ conFiltro = true }: { conFiltro?: boolean }) => {
    const unread = notificaciones.filter(n => !n.leida).length

    const nsDeCiudad = necesidades.filter(n => ciudadSectores.some(s => s.id === n.sector_id))
    // Sin checks activos se muestran todas; con checks, solo los estados marcados.
    const hayFiltroEstado = nEstado.pendientes || nEstado.proceso || nEstado.resueltos
    const nsFiltered = nsDeCiudad.filter(n => {
      const esPendiente = n.estado === 'requiere' && !n.responsable
      const esProceso = n.estado === 'requiere' && n.responsable
      const esResuelta = n.estado === 'atendida'
      if (!hayFiltroEstado) return true
      return (nEstado.pendientes && esPendiente) || (nEstado.proceso && esProceso) || (nEstado.resueltos && esResuelta)
    })
      // Orden: pendientes primero, en proceso en medio, atendidas al final;
      // dentro de cada grupo las más recientes primero.
      .sort((a, b) => {
        // Orden «más cercanas a mí»: manda la posición del sector; lo demás sigue igual dentro de cada sector.
        if (ordenCercano) {
          const ra = cercaniaSector.get(a.sector_id)?.rank ?? Number.MAX_SAFE_INTEGER
          const rb = cercaniaSector.get(b.sector_id)?.rank ?? Number.MAX_SAFE_INTEGER
          if (ra !== rb) return ra - rb
        }
        const ua = a.estado === 'requiere' && !a.responsable ? 0 : a.estado === 'requiere' ? 1 : 2
        const ub = b.estado === 'requiere' && !b.responsable ? 0 : b.estado === 'requiere' ? 1 : 2
        if (ua !== ub) return ua - ub
        return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
      })

    const ofs = ofrecimientos
      .filter(o => matchesCiudad(o.ciudad))
      .filter(o =>
        oFilter === 'disponibles' ? (o.estado === 'disponible' && !o.reservado_por)
        : oFilter === 'reservados' ? (o.estado === 'disponible' && o.reservado_por)
        : oFilter === 'entregados' ? o.estado === 'entregado'
        : true)

    const ds = danos
      .filter(d => matchesCiudad(d.ciudad))
      .filter(d =>
        dFilter === 'pendientes' ? d.estado === 'pendiente'
        : dFilter === 'visita' ? d.estado === 'visita_programada'
        : dFilter === 'visitados' ? d.estado === 'visitado'
        : true)

    const nsNoticias = noticias.filter(n => n.ciudad === null || matchesCiudad(n.ciudad))

    return (
      <div>
        {/* Filtro por estado: solo en el popup de reportes, no en el panel lateral */}
        {conFiltro && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '4px 0 10px', borderBottom: '1px solid #eef0f3', marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--c-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Filtrar por estado:</span>
          {[
            { id: 'pendientes', label: 'Pendientes' },
            { id: 'proceso', label: 'En proceso' },
            { id: 'resueltos', label: 'Resueltos' },
          ].map(c => (
            <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', color: 'var(--c-text)', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={nEstado[c.id as keyof typeof nEstado]}
                onChange={e => setNEstado(p => ({ ...p, [c.id]: e.target.checked }))}
                style={{ width: 15, height: 15, accentColor: '#5b34c9', cursor: 'pointer' }}
              />
              {c.label}
            </label>
          ))}
        </div>
        )}

        {/* 🔔 Actividad reciente — notificaciones en tiempo real */}
        <ReportSection id="actividad" icon="🔔" title="Actividad reciente" count={reciente.length}
          badge={unread > 0 ? <span className="tag tag-red" style={{ fontSize: 10 }}>{unread} nuevas</span> : null}>
          {reciente.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '6px 0' }}>
              Sin actividad todavía. Cuando alguien reporte una necesidad, una mascota, un ofrecimiento,
              una vivienda o un daño —o se publique una noticia— aparecerá aquí en tiempo real.
            </p>
          ) : (
            reciente.map(n => (
              <div
                key={n.key}
                onClick={() => {
                  if (n.type === 'noticia') setPage('noticias')
                  else if (n.detail) openDetail(n.detail)
                }}
                style={{ display: 'flex', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--c-border-soft)', alignItems: 'flex-start', cursor: 'pointer' }}
              >
                <span style={{ fontSize: 16, color: 'var(--c-brand-text)', display: 'inline-flex', paddingTop: 2 }}><Emo e={NOTIF_ICONS[n.type]} fallback={BellIcon} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--c-text)' }}>{n.mensaje}</p>
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-subtle)' }}>{n.ciudad ?? 'Todas las ciudades'} · {timeAgo(n.at)}</p>
                </div>
              </div>
            ))
          )}
        </ReportSection>

        {/* 🌫️ Alertas CO₂ — Patente UNAL NC2022-0005468 */}
        {(() => {
          const co2List = zonasCo2
            .filter(z => matchesCiudad(z.ciudad))
            .slice()
            .sort((a, b) => {
              const aa = a.zona === 'zona_2' ? -1 : (a.ultima_lectura?.asimetria_pct ?? 0)
              const ab = b.zona === 'zona_2' ? -1 : (b.ultima_lectura?.asimetria_pct ?? 0)
              return ab - aa
            })
          const alertasAltas = co2List.filter(z => z.zona === 'zona_1' && z.ultima_lectura?.nivel === 'alta').length
          return (
            <ReportSection
              id="co2"
              icon="🌫️"
              title="Alertas CO₂ (Ionosfera)"
              count={co2List.length}
              badge={alertasAltas > 0
                ? <span style={{ background: 'var(--c-danger-bg)', color: 'var(--c-danger-text)', border: '1px solid color-mix(in srgb, var(--c-danger) 40%, transparent)', borderRadius: 999, padding: '1px 6px', fontSize: 10, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{alertasAltas} alerta{alertasAltas > 1 ? 's' : ''}</span>
                : null}
            >
              <p style={{ fontSize: 11, color: 'var(--c-muted)', margin: '0 0 8px' }}>
                Patente UNAL NC2022-0005468 · Umbral de alarma: asimetría Aₙₑ &gt; 10 % frente a Zona 2.
              </p>
              {co2List.length === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '6px 0' }}>Sin estaciones ionosféricas activas.</p>
              ) : (
                co2List.map(z => {
                  const meta = co2Meta(z)
                  const l = z.ultima_lectura
                  return (
                    <div
                      key={z.id}
                      onClick={() => openDetail({
                        titulo: `${z.nombre}`,
                        ubicacion: `${z.barrio ? z.barrio + ' · ' : ''}${z.ciudad}`,
                        lat: z.lat,
                        lng: z.lng,
                        co2Id: z.id,
                        co2: z,
                      })}
                      style={{ padding: '9px 0', borderBottom: '1px solid var(--c-border-soft)', cursor: 'pointer' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--c-text)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <Emo e={meta.isRef ? '🌲' : '📡'} /> {z.nombre}
                        </span>
                        <span style={{
                          flexShrink: 0,
                          fontSize: 10,
                          fontWeight: 800,
                          fontVariantNumeric: 'tabular-nums',
                          padding: '2px 6px',
                          borderRadius: 3,
                          background: meta.nivel === 'alta' && !meta.isRef ? '#fee2e2' : meta.nivel === 'sin_definir' && !meta.isRef ? '#fef3c7' : '#ecfdf5',
                          color: meta.color,
                          border: `1px solid ${meta.color}33`,
                        }}>
                          {meta.isRef ? 'REF Z2' : `${meta.ane.toFixed(1)} % · ${meta.estadoCorto}`}
                        </span>
                      </div>
                      <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {z.ciudad}{l ? ` · f₀ ${l.f0_mhz.toFixed(2)} MHz · Nₑ ${l.ne_zona.toFixed(2)}` : ''}
                      </p>
                    </div>
                  )
                })
              )}
            </ReportSection>
          )
        })()}

        {/* 📍 Sectores */}

        {/* 🆘 Necesidades (alimentos y demás) */}
        <ReportSection id="necesidades" icon="🆘" title="Necesidades" count={nsDeCiudad.length}>
          <Chips
            options={[{ id: 'recientes', label: 'Más recientes' }, { id: 'cercanos', label: 'Más cercanas a mí' }]}
            value={orden}
            onChange={id => setOrden(id as 'recientes' | 'cercanos')}
          />
          {orden === 'cercanos' && !miPos && (
            <p style={{ fontSize: 11.5, color: 'var(--c-muted)', margin: '0 0 6px' }}>
              {estadoUbicacion === 'denegado' ? 'Permite la ubicación para ordenar por cercanía.' : estadoUbicacion === 'error' ? 'No se pudo obtener tu ubicación.' : 'Buscando tu ubicación…'}
            </p>
          )}
          {ordenCercano && (
            <p style={{ fontSize: 11, color: 'var(--c-subtle)', margin: '0 0 6px' }}>
              {rutas ? 'Distancia y tiempo por calles para las más cercanas; el resto, en línea recta.' : 'Distancia en línea recta.'}
            </p>
          )}
          {nsFiltered.length === 0 && <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '6px 0' }}>Sin necesidades con este filtro.</p>}
          {(() => {
            // Agrupa por tipo (canónico) para mostrar cada familia junta, separada por una línea gris
            const grupos = new Map<string, typeof nsFiltered>()
            for (const n of nsFiltered) {
              const k = needLabel(n.tipo)
              const arr = grupos.get(k)
              if (arr) arr.push(n)
              else grupos.set(k, [n])
            }
            return Array.from(grupos.entries()).map(([tipo, items], idx) => (
              <div key={tipo} style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--c-border-strong)', marginTop: idx === 0 ? 0 : 10, paddingTop: idx === 0 ? 0 : 10 }}>
                <p style={{ fontSize: 11, fontWeight: 800, color: 'var(--c-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', margin: '0 0 4px' }}>
                  {needIcon(items[0]?.tipo)} {tipo} ({items.length})
                </p>
                {items.map(n => {
                  const sector = sectores.find(s => s.id === n.sector_id)
                  const urgente = n.estado === 'requiere' && !n.responsable
                  return (
                    <div key={n.id} onClick={() => openDetail({
                      titulo: `${n.tipo}`,
                      detalle: n.descripcion || undefined,
                      ubicacion: sector?.nombre,
                      telefono: n.telefono_reporta,
                      lat: sector?.lat, lng: sector?.lng,
                      imagenes: n.imagen ? [n.imagen] : undefined,
                      editable: { tipo: 'necesidad', id: n.id, sectorId: n.sector_id },
                    })} style={{ padding: '10px 0', borderBottom: '1px solid var(--c-border-soft)', cursor: 'pointer' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{needIcon(n.tipo)} {n.tipo}{n.cantidad ? ` — ${n.cantidad}` : ''}</span>
                        <span className={urgente ? 'tag tag-red' : n.estado === 'atendida' ? 'tag tag-green' : 'tag tag-orange'} style={{ fontSize: 10, flexShrink: 0 }}>
                          {urgente ? 'Urgente' : n.estado === 'atendida' ? 'Atendida' : 'En proceso'}
                        </span>
                      </div>
                      <p style={{ margin: '2px 0', fontSize: 11.5, color: 'var(--c-muted)' }}><MapPinIcon className="ico" size="1em" aria-hidden /> {sector?.nombre ?? 'Sector'}{textoCercania(n.sector_id) ? <> · <strong style={{ color: 'var(--c-brand-text)' }}>{textoCercania(n.sector_id)}</strong></> : null}</p>
                      {urgente && (
                        <button onClick={(e) => { e.stopPropagation(); setHelpTarget({ tabla: 'necesidades', id: n.id, titulo: n.tipo }) }} className="btn btn-primary btn-sm" style={{ marginTop: 4 }}><HandIcon className="ico" size="1em" aria-hidden /> Yo ayudo</button>
                      )}
                      {(() => {
                        // Si la resuelta/en proceso tiene punto de apoyo asociado, se muestra su logo
                        const punto = n.ayuda_punto_apoyo_id ? puntosApoyo.find(p => p.id === n.ayuda_punto_apoyo_id) : null
                        if (punto) {
                          return (
                            <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-brand-text)', display: 'flex', alignItems: 'center', gap: 5 }}>
                              {punto.imagen
                                ? <img src={punto.imagen} alt={punto.nombre} style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--c-tint-line)' }} />
                                : <StoreIcon size={15} aria-hidden />}
                              {punto.nombre}
                            </p>
                          )
                        }
                        if (n.responsable) return <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-brand-text)' }}><HandIcon className="ico" size="1em" aria-hidden /> {n.responsable.nombre}</p>
                        return null
                      })()}
                    </div>
                  )
                })}
              </div>
            ))
          })()}
        </ReportSection>

        {/* 🤝 Ofrecimientos */}
        <ReportSection id="ofrecimientos" icon="🤝" title="Ofrecimientos" count={ofrecimientos.filter(o => matchesCiudad(o.ciudad)).length}>
          <Chips value={oFilter} onChange={setOFilter} options={[
            { id: 'disponibles', label: 'Disponibles' },
            { id: 'reservados', label: 'Reservados' },
            { id: 'entregados', label: 'Entregados' },
            { id: 'todos', label: 'Todos' },
          ]} />
          {ofs.length === 0 && <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '6px 0' }}>Sin ofrecimientos con este filtro.</p>}
          {ofs.map(o => (
            <div key={o.id} onClick={() => openDetail({
              titulo: `${o.tipo}`,
              detalle: o.descripcion || undefined,
              telefono: o.telefono_ofrece,
              imagenes: o.imagen ? [o.imagen] : undefined,
              editable: { tipo: 'ofrecimiento', id: o.id },
            })} style={{ padding: '10px 0', borderBottom: '1px solid var(--c-border-soft)', cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{o.tipo}{o.cantidad ? ` — ${o.cantidad}` : ''}</span>
                <span className={o.estado === 'entregado' ? 'tag tag-gray' : o.reservado_por ? 'tag tag-orange' : 'tag tag-green'} style={{ fontSize: 10, flexShrink: 0 }}>
                  {o.estado === 'entregado' ? 'Entregado' : o.reservado_por ? 'Reservado' : 'Disponible'}
                </span>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--c-muted)' }}><HandHeartIcon className="ico" size="1em" aria-hidden /> {o.nombre_ofrece}</p>
            </div>
          ))}
        </ReportSection>

        {/* 🏚️ Daños */}
        <ReportSection id="danos" icon="🏚️" title="Daños estructurales" count={danos.filter(d => matchesCiudad(d.ciudad)).length}>
            <Chips value={dFilter} onChange={setDFilter} options={[
              { id: 'pendientes', label: 'Pendientes' },
              { id: 'visita', label: 'Con visita' },
              { id: 'visitados', label: 'Visitados' },
              { id: 'todos', label: 'Todos' },
            ]} />
            {ds.length === 0 && <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '6px 0' }}>Sin reportes con este filtro.</p>}
            {ds.map(d => (
              <div key={d.id} onClick={() => openDetail({
                titulo: `${d.tipo_inmueble} — ${d.direccion}`,
                detalle: d.descripcion || undefined,
                ubicacion: d.direccion,
                telefono: d.telefono_reportante,
                lat: d.lat, lng: d.lng,
                imagenes: d.imagen ? [d.imagen] : undefined,
                editable: { tipo: 'dano', id: d.id },
              })} style={{ padding: '10px 0', borderBottom: '1px solid var(--c-border-soft)', cursor: 'pointer' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{d.tipo_inmueble} — {d.direccion}</span>
                  <span className={d.estado === 'pendiente' ? 'tag tag-red' : d.estado === 'visita_programada' ? 'tag tag-orange' : 'tag tag-green'} style={{ fontSize: 10, flexShrink: 0 }}>
                    {d.estado === 'pendiente' ? 'Pendiente' : d.estado === 'visita_programada' ? 'Visita' : 'Visitado'}
                  </span>
                </div>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-subtle)' }}>Nivel: {d.nivel_percibido}</p>
              </div>
            ))}
          </ReportSection>

        {/* 📰 Noticias */}
        <ReportSection id="noticias" icon="📰" title="Noticias" count={nsNoticias.length}>
          {nsNoticias.length === 0 && <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '6px 0' }}>Sin comunicados publicados.</p>}
          {nsNoticias.map(n => (
            <div key={n.id} onClick={() => setPage('noticias')} style={{ padding: '10px 0', borderBottom: '1px solid var(--c-border-soft)', cursor: 'pointer' }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--c-brand-text)' }}>{n.titulo} <span style={{ fontSize: 11, color: 'var(--c-subtle)', fontWeight: 400 }}>→ ver</span></p>
              <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-subtle)' }}><PenLineIcon className="ico" size="1em" aria-hidden /> {n.autor || 'Equipo'} · {timeAgo(n.fecha + 'T00:00:00Z')}</p>
            </div>
          ))}
        </ReportSection>
      </div>
    )
  }

  // Layer toggle buttons (shared between desktop and mobile)
  // compact: en móvil se muestran solo con ícono para ocupar menos espacio
  const LayerToggles = ({ bottomOffset = 60, compact = false }: { bottomOffset?: number; compact?: boolean }) => {
    const buttons = [
      ...NEED_LAYERS.map(t => ({
        key: t.key,
        icon: t.icon,
        label: t.label,
      })),
      { key: 'puntos', icon: '🏪', label: 'Puntos de apoyo' },
      { key: 'eventos', icon: '📅', label: 'Eventos' },
      { key: 'danos', icon: '🏚️', label: 'Daños' },
      { key: 'co2', icon: '🌫️', label: 'Alerta CO₂ (Ionosfera)' },
    ]
    const allOn = buttons.every(b => layers[b.key])

    const activas = buttons.filter(b => layers[b.key]).length

    return (
      <>
        <div style={{ position: 'absolute', bottom: bottomOffset, left: 10, zIndex: 400, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6, pointerEvents: 'none' }}>
          {capasOpen && (
            <div className="capas-panel" role="group" aria-label="Capas del mapa">
              <div className="capas-head">
                <strong>Capas del mapa</strong>
                <button
                  type="button"
                  className="capas-all"
                  onClick={() => setLayers(prev => Object.fromEntries(Object.keys(prev).map(k => [k, !allOn])))}
                >
                  {allOn ? <><EyeOffIcon size={14} aria-hidden /> Ocultar todas</> : <><EyeIcon size={14} aria-hidden /> Ver todas</>}
                </button>
                <button type="button" className="capas-close" onClick={() => setCapasOpen(false)} aria-label="Cerrar capas"><XIcon size={16} aria-hidden /></button>
              </div>
              <div className="capas-grid">
                {buttons.map(btn => {
                  const active = layers[btn.key]
                  return (
                    <button
                      key={btn.key}
                      type="button"
                      className={`capa${active ? ' on' : ''}`}
                      onClick={() => toggleLayer(btn.key)}
                      title={allOn ? `${btn.label} (solo esta)` : btn.label}
                      aria-pressed={active}
                    >
                      <Emo e={btn.icon} size={15} />
                      <span>{btn.label}</span>
                    </button>
                  )
                })}
              </div>
              {allOn && <p className="capas-tip">Toca una capa para ver solo esa.</p>}
            </div>
          )}
          {/* Capas: un solo botón que abre el panel (antes eran 15 botones en columna) */}
          <button
            type="button"
            className="capas-btn"
            onClick={() => setCapasOpen(o => !o)}
            aria-expanded={capasOpen}
            aria-label={`Capas del mapa: ${activas} de ${buttons.length} visibles`}
          >
            <LayersIcon size={compact ? 18 : 16} aria-hidden />
            {!compact && 'Capas'}
            <span className="capas-count">{activas}</span>
          </button>

          {/* 📋 Ver reportes + 🆘 NECESITO AYUDA — móvil: dentro de la columna, debajo de las capas */}
          {compact && (
            <>
              <button
                onClick={() => setReportesModalOpen(true)}
                title="Puedo ayudar"
                className="ver-reportes"
                style={{
                  pointerEvents: 'auto',
                  padding: '8px 14px', fontSize: 12, marginTop: 4,
                }}
              >
                <HandHeartIcon className="ico" size="1em" aria-hidden /> PUEDO AYUDAR
              </button>
              <button
                onClick={handleNecesitoAyuda}
                className="necesito-ayuda"
                style={{
                  pointerEvents: 'auto',
                  padding: '8px 14px', fontSize: 12, marginTop: 4,
                }}
              >
                <LifeBuoyIcon className="ico" size="1em" aria-hidden /> NECESITO AYUDA
              </button>
            </>
          )}
        </div>

        {/* 📋 Ver reportes + 🆘 NECESITO AYUDA — desktop: a la derecha, bajo la campana */}
        {!compact && (
          <div style={{ position: 'absolute', bottom: bottomOffset, right: 10, zIndex: 400, display: 'flex', alignItems: 'flex-end', gap: 20, pointerEvents: 'none' }}>
            <button
              onClick={() => setReportesModalOpen(true)}
              title="Puedo ayudar"
              className="ver-reportes"
              style={{
                pointerEvents: 'auto',
                padding: '9px 14px', fontSize: 13,
              }}
            >
              <HandHeartIcon className="ico" size="1em" aria-hidden /> PUEDO AYUDAR
            </button>
            <button
              onClick={handleNecesitoAyuda}
              className="necesito-ayuda"
              style={{
                pointerEvents: 'auto',
                padding: '9px 16px', fontSize: 13,
              }}
            >
              <LifeBuoyIcon className="ico" size="1em" aria-hidden /> NECESITO AYUDA
            </button>
          </div>
        )}
      </>
    )
  }

  const sheetHeights: Record<string, string> = {
    collapsed: 'calc(100% - 58px)',  // only handle visible
    peek: '45%',
    full: '82%',
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>

      {/* Map wrapper */}
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, position: 'relative' }}>
        <div className="map-layout">
          {/* ── Map ── */}
          <div className="map-container" style={{ position: 'relative' }}>
            <div ref={mapRef} style={{ height: '100%', width: '100%' }} />

            {/* Centrar el mapa en mi ubicación (solo si ya hay posición) */}
            {miPos && (
              <button
                type="button"
                aria-label="Centrar el mapa en mi ubicación"
                title="Centrar el mapa en mi ubicación"
                onClick={() => mapInstance.current?.flyTo([miPos.lat, miPos.lng], Math.max(mapInstance.current.getZoom(), 15))}
                style={{ position: 'absolute', top: 90, right: 10, zIndex: 500, width: 40, height: 40, borderRadius: 10, border: '2px solid rgba(0,0,0,0.2)', background: 'var(--c-surface)', color: '#2563eb', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'var(--shadow-sm)' }}
              >
                <LocateFixedIcon className="ico" size="1.3em" aria-hidden />
              </button>
            )}

            {/* 🔍 Buscador de reportes por PIN o teléfono */}
            <div className="map-search" style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 500 }}>
              <input
                className="form-input map-search-input"
                placeholder="Buscar por PIN, teléfono o descripción…"
                value={searchQ}
                onChange={e => setSearchQ(e.target.value)}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 250)}
                style={{
                  background: 'var(--c-surface-glass)', backdropFilter: 'blur(4px)',
                  boxShadow: '0 2px 10px rgba(0,0,0,0.2)', borderRadius: 999,
                  border: '1px solid var(--c-border-strong)',
                }}
              />
              {searchOpen && searchQ.trim().length >= 3 && (
                <div
                  onMouseDown={e => e.preventDefault()}
                  style={{
                    marginTop: 6, background: 'var(--c-surface)', borderRadius: 12,
                    boxShadow: '0 6px 24px rgba(0,0,0,0.18)', border: '1px solid var(--c-border)',
                    maxHeight: 320, overflowY: 'auto', textAlign: 'left',
                  }}
                >
                  {searchResults.length === 0 ? (
                    <p style={{ padding: '14px 16px', margin: 0, fontSize: 13, color: 'var(--c-muted)' }}>Sin resultados para “{searchQ.trim()}”</p>
                  ) : (
                    searchResults.map((r, i) => (
                      <button
                        key={`${r.tabla}-${r.id}-${i}`}
                        onClick={() => openSearchResult(r)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                          background: 'none', border: 'none', borderBottom: '1px solid var(--c-border-soft)',
                          padding: '10px 14px', cursor: 'pointer', fontFamily: 'Nunito, sans-serif',
                        }}
                      >
                        <span style={{ fontSize: 18, flexShrink: 0, display: 'inline-flex', color: 'var(--c-brand-text)' }}><Emo e={r.tipo === 'necesidad' ? needIcon(r.titulo) : RESULT_ICONS[r.tipo]} fallback={SearchIcon} /></span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--c-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.titulo}
                          </span>
                          <span style={{ display: 'block', fontSize: 11.5, color: 'var(--c-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.detalle || r.ciudad}
                          </span>
                        </span>
                        <span
                          style={{
                            flexShrink: 0, fontSize: 10.5, fontWeight: 800, borderRadius: 999,
                            padding: '3px 8px',
                            color: r.coincidencia === 'pin' ? 'var(--c-brand-text)' : r.coincidencia === 'texto' ? 'var(--c-brand-text)' : 'var(--c-brand-deep-text)',
                            background: r.coincidencia === 'pin' ? 'var(--c-tint-1)' : r.coincidencia === 'texto' ? 'var(--c-tint-1)' : 'var(--c-tint-1)',
                          }}
                        >
                          {r.coincidencia === 'pin' ? 'PIN' : r.coincidencia === 'texto' ? 'Descripción' : 'Teléfono'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {!mapReady && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--c-bg)' }}>
                <span style={{ color: 'var(--c-brand-text)', fontWeight: 600 }}>Cargando mapa...</span>
              </div>
            )}

            {/* Desktop layer toggles — pegados al fondo (marcadores y botones de ayuda) */}
            <div className="map-toggles-desktop">
              <LayerToggles bottomOffset={14} />
            </div>

            {/* Mobile layer toggles — compactos (solo ícono), 15px sobre el navbar; ocultos al expandir el sheet */}
            {sheetState === 'collapsed' && (
              <div className="map-toggles-mobile">
                <LayerToggles bottomOffset={77} compact />
              </div>
            )}

            {/* Centro de notificaciones */}
            <button
              onClick={() => {
                markAllRead()
                if (window.matchMedia('(max-width: 720px)').matches) {
                  setNotifPanelOpen(true)
                } else {
                  setNotifModalOpen(true)
                }
              }}
              title="Centro de notificaciones"
              className="notif-bell"
              style={{
                position: 'absolute', bottom: 60, right: 10, zIndex: 400,
                background: 'var(--c-surface-glass)', border: '2px solid #5b34c9',
                borderRadius: 999, width: 40, height: 40, cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 2px 10px rgba(0,0,0,0.2)', backdropFilter: 'blur(4px)', fontSize: 17,
              }}
            >
              <BellIcon className="ico" size="1em" aria-hidden />
              {unreadCount > 0 && (
                <span style={{ position: 'absolute', top: -4, right: -4, background: '#5b34c9', color: '#fff', fontSize: 10, fontWeight: 800, minWidth: 18, height: 18, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>

          {/* ── Desktop Sidebar (centro de reportes) ── */}
          <div className="map-sidebar">
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--c-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}><ClipboardListIcon className="ico" size="1em" aria-hidden /> Reportes</h2>
              {unreadCount > 0 && <span className="tag tag-red" style={{ fontSize: 10 }}>{unreadCount} nuevas</span>}
            </div>
            <div style={{ flex: 1, overflow: 'auto' }}>
              <ReportesPanel conFiltro={false} />
            </div>
          </div>
        </div>

        {/* ── Mobile Bottom Sheet (centro de reportes) ── */}
        <div
          className="map-bottom-sheet"
          style={{ top: sheetHeights[sheetState] }}
        >
          {/* Pull handle */}
          <div
            className="sheet-handle-area"
            onClick={() => setSheetState(s => s === 'collapsed' ? 'peek' : s === 'peek' ? 'full' : 'collapsed')}
          >
            <div className="sheet-handle-pill" />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px 10px', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-text)' }}><ClipboardListIcon className="ico" size="1em" aria-hidden /> Reportes</span>
                {unreadCount > 0 && <span className="tag tag-red" style={{ fontSize: 10 }}>{unreadCount} nuevas</span>}
                {ciudadSectores.filter(s => getSectorEstado(s.id) === 'requiere').length > 0 && (
                  <span className="tag tag-red" style={{ fontSize: 10 }}>
                    {ciudadSectores.filter(s => getSectorEstado(s.id) === 'requiere').length} urgentes
                  </span>
                )}
              </div>
              <span style={{ color: 'var(--c-subtle)', fontSize: 14, userSelect: 'none' }}>
                {sheetState === 'collapsed' ? '▲' : sheetState === 'full' ? '▼' : '⋯'}
              </span>
            </div>
          </div>

          {/* Panel de reportes por secciones */}
          <div style={{ flex: 1, overflow: 'auto', overscrollBehavior: 'contain' }}>
            <ReportesPanel conFiltro={false} />
          </div>
        </div>
      </div>

      {/* ── Notificaciones (móvil): panel desplegable desde arriba ── */}
      {notifPanelOpen && (
        <>
          <div className="notif-top-backdrop" onClick={() => setNotifPanelOpen(false)} />
          <div className="notif-top-panel">
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--c-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: 'var(--c-text)' }}><BellIcon className="ico" size="1em" aria-hidden /> Notificaciones</h2>
              <button onClick={() => setNotifPanelOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }} aria-label="Cerrar">
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--c-muted)" strokeWidth="2" strokeLinecap="round">
                  <line x1="4" y1="4" x2="16" y2="16" /><line x1="16" y1="4" x2="4" y2="16" />
                </svg>
              </button>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '4px 16px 16px' }}>
              <h3 style={{ fontSize: 12, fontWeight: 800, color: 'var(--c-brand-text)', margin: '10px 0 4px', textTransform: 'uppercase', letterSpacing: '0.4px' }}><LifeBuoyIcon className="ico" size="1em" aria-hidden /> Últimos reportes pendientes</h3>
              {pendingNeeds.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--c-muted)', padding: '8px 0' }}>No hay reportes pendientes.</p>
              ) : (
                pendingNeeds.map(n => renderPendingItem(n))
              )}

              <h3 style={{ fontSize: 12, fontWeight: 800, color: 'var(--c-brand-text)', margin: '14px 0 4px', textTransform: 'uppercase', letterSpacing: '0.4px' }}><BellIcon className="ico" size="1em" aria-hidden /> Actividad reciente</h3>
              {reciente.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--c-muted)', padding: '8px 0' }}>
                  Sin actividad todavía. Cuando alguien reporte una necesidad, mascota, ofrecimiento,
                  vivienda o daño —o se publique una noticia— aparecerá aquí en tiempo real.
                </p>
              ) : (
                reciente.map(n => (
                  <div
                    key={n.key}
                    onClick={() => {
                      if (n.type === 'noticia') setPage('noticias')
                      else if (n.detail) openDetail(n.detail)
                    }}
                    style={{ display: 'flex', gap: 8, padding: '10px 0', borderBottom: '1px solid var(--c-border-soft)', alignItems: 'flex-start', cursor: 'pointer' }}
                  >
                    <span style={{ fontSize: 16, color: 'var(--c-brand-text)', display: 'inline-flex', paddingTop: 2 }}><Emo e={NOTIF_ICONS[n.type]} fallback={BellIcon} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{n.mensaje}</p>
                      <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-subtle)' }}>{n.ciudad ?? 'Todas las ciudades'} · {timeAgo(n.at)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Modal de reportes: todos los reportes por secciones ── */}
      {reportesModalOpen && (
        <div className="reportes-overlay" onClick={() => setReportesModalOpen(false)}>
          <div className="reportes-modal" onClick={e => e.stopPropagation()}>
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--c-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: 'var(--c-text)' }}>
                <ClipboardListIcon className="ico" size="1em" aria-hidden /> Reportes
                {unreadCount > 0 && <span className="tag tag-red" style={{ fontSize: 10, marginLeft: 8 }}>{unreadCount} nuevas</span>}
              </h2>
              <button onClick={() => setReportesModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }} aria-label="Cerrar">
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--c-muted)" strokeWidth="2" strokeLinecap="round">
                  <line x1="4" y1="4" x2="16" y2="16" /><line x1="16" y1="4" x2="4" y2="16" />
                </svg>
              </button>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 16px' }}>
              {/* Buscador amplio (PIN, teléfono, descripción, tipo…) como el del mapa */}
              <div style={{ position: 'relative', margin: '12px 0 4px' }}>
                <input
                  className="form-input"
                  placeholder="Buscar por PIN, teléfono o descripción…"
                  value={searchQ}
                  onChange={e => setSearchQ(e.target.value)}
                  onFocus={() => setSearchOpen(true)}
                  onBlur={() => setTimeout(() => setSearchOpen(false), 250)}
                  style={{ borderRadius: 999, padding: '9px 14px', fontSize: 13.5 }}
                />
                {searchOpen && searchQ.trim().length >= 3 && (
                  <div
                    onMouseDown={e => e.preventDefault()}
                    style={{
                      position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30,
                      marginTop: 6, background: 'var(--c-surface)', borderRadius: 12,
                      boxShadow: '0 6px 24px rgba(0,0,0,0.18)', border: '1px solid var(--c-border)',
                      maxHeight: 300, overflowY: 'auto', textAlign: 'left',
                    }}
                  >
                    {searchResults.length === 0 ? (
                      <p style={{ padding: '14px 16px', margin: 0, fontSize: 13, color: 'var(--c-muted)' }}>Sin resultados para “{searchQ.trim()}”</p>
                    ) : (
                      searchResults.map((r, i) => (
                        <button
                          key={`${r.tabla}-${r.id}-${i}`}
                          onClick={() => openSearchResult(r)}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                            background: 'none', border: 'none', borderBottom: '1px solid var(--c-border-soft)',
                            padding: '10px 14px', cursor: 'pointer', fontFamily: 'Nunito, sans-serif',
                          }}
                        >
                          <span style={{ fontSize: 18, flexShrink: 0, display: 'inline-flex', color: 'var(--c-brand-text)' }}><Emo e={r.tipo === 'necesidad' ? needIcon(r.titulo) : RESULT_ICONS[r.tipo]} fallback={SearchIcon} /></span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: 'var(--c-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {r.titulo}
                            </span>
                            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--c-subtle)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {r.coincidencia === 'pin' ? `PIN · ${r.ciudad}` : r.coincidencia === 'texto' ? `Descripción · ${r.ciudad}` : `Teléfono · ${r.ciudad}`}
                            </span>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              <ReportesPanel />
            </div>
          </div>
        </div>
      )}

      {/* ── Campana (desktop): modal de reportes pendientes de atención ── */}
      {notifModalOpen && (
        <Modal title="Reportes pendientes" onClose={() => setNotifModalOpen(false)} hideCancel>
          {pendingNotif.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>No hay reportes pendientes de atención en este momento.</p>
          ) : (
            <>
              <Chips
                options={[{ id: 'recientes', label: 'Más recientes' }, { id: 'cercanos', label: 'Más cercanos a mí' }]}
                value={orden}
                onChange={id => setOrden(id as 'recientes' | 'cercanos')}
              />
              {orden === 'cercanos' && !miPos && (
                <p style={{ fontSize: 11.5, color: 'var(--c-muted)', margin: '0 0 6px' }}>
                  {estadoUbicacion === 'denegado' ? 'Permite la ubicación para ordenar por cercanía.' : estadoUbicacion === 'error' ? 'No se pudo obtener tu ubicación.' : 'Buscando tu ubicación…'}
                </p>
              )}
              <p style={{ fontSize: 12, color: 'var(--c-muted)', margin: '0 0 8px' }}>
                {ordenCercano ? 'Los 10 pendientes más cercanos a ti.' : `${pendingNotif.length} reporte(s) pendiente(s) de atención.`}
              </p>
              {pendingCercanos.map(n => renderPendingItem(n))}
            </>
          )}
        </Modal>
      )}

      {/* Detalle del reporte seleccionado */}
      {detailItem && (() => {
        const liveCo2: ZonaCo2 | undefined = detailItem.co2Id
          ? (zonasCo2.find(z => z.id === detailItem.co2Id) ?? detailItem.co2)
          : detailItem.co2
        if (liveCo2) {
          const meta = co2Meta(liveCo2)
          const l = liveCo2.ultima_lectura
          const barPct = Math.min(100, (meta.ane / 20) * 100)
          return (
            <Modal title={detailItem.titulo} onClose={() => setDetailItem(null)} hideCancel>
              <div style={{ border: `1px solid ${meta.color}40`, borderLeft: `4px solid ${meta.color}`, borderRadius: 4, padding: '10px 12px', background: 'var(--c-gray-bg-2)', marginBottom: 12 }}>
                <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.06em', color: 'var(--c-muted)', marginBottom: 3 }}>
                  PATENTE UNAL NC2022-0005468 · CÓDIGO {liveCo2.codigo}
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: meta.color }}>
                  {meta.estadoLabel}
                </div>
                {detailItem.ubicacion && (
                  <div style={{ fontSize: 12, color: 'var(--c-text-2)', marginTop: 3 }}><MapPinIcon className="ico" size="1em" aria-hidden /> {detailItem.ubicacion} · Radio ionosférico {liveCo2.radio_m} m</div>
                )}
              </div>

              {l ? (
                <>
                  {/* Escala visual de asimetría A_ne con umbrales oficiales <2%, 2-10%, >10% */}
                  <div style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '10px 12px', marginBottom: 12, background: 'var(--c-surface)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--c-text-2)' }}>
                        Ec. (2) Asimetría densidad de electrones (Aₙₑ)
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: meta.color, fontVariantNumeric: 'tabular-nums' }}>
                        {l.asimetria_pct.toFixed(2)} %
                      </span>
                    </div>
                    <div style={{ position: 'relative', height: 8, background: 'var(--c-border)', borderRadius: 2, overflow: 'hidden', marginBottom: 5 }}>
                      <div style={{ width: `${barPct}%`, height: '100%', background: meta.color, transition: 'width 0.3s cubic-bezier(0.22, 1, 0.36, 1)' }} />
                      <div title="Umbral 2 %" style={{ position: 'absolute', left: '10%', top: 0, bottom: 0, width: 1.5, background: 'var(--c-text)' }} />
                      <div title="Umbral alarma 10 %" style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, background: '#991b1b' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--c-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      <span>0 %</span>
                      <span>2 % (Sin definir)</span>
                      <span style={{ color: '#b91c1c', fontWeight: 700 }}>10 % (Alarma CO₂)</span>
                      <span>20 %+</span>
                    </div>
                  </div>

                  {/* Métricas físicas de las Ecuaciones (1) y (3) */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12, fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '8px 10px' }}>
                      <div style={{ fontSize: 10.5, color: 'var(--c-muted)' }}>Ec. (1) Nₑ Zona (f₀²/9)</div>
                      <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--c-text)' }}>{l.ne_zona.toFixed(4)}</div>
                    </div>
                    <div style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '8px 10px' }}>
                      <div style={{ fontSize: 10.5, color: 'var(--c-muted)' }}>Nₑ Referencia (Zona 2)</div>
                      <div style={{ fontSize: 15, fontWeight: 800, color: '#0f766e' }}>{l.ne_referencia.toFixed(4)}</div>
                    </div>
                    <div style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '8px 10px' }}>
                      <div style={{ fontSize: 10.5, color: 'var(--c-muted)' }}>Frecuencia de corte f₀</div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--c-text)' }}>{l.f0_mhz.toFixed(3)} MHz</div>
                    </div>
                    <div style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '8px 10px' }}>
                      <div style={{ fontSize: 10.5, color: 'var(--c-muted)' }}>Ec. (3) Modulador vₘ / FM</div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--c-text)' }}>{l.vm_mv.toFixed(3)} mV · {l.f_mod_hz.toFixed(0)} Hz</div>
                    </div>
                  </div>

                  {/* Etapa 610: 3 mediciones consecutivas */}
                  <div style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '8px 10px', marginBottom: 10, fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-text-2)', marginBottom: 4 }}>
                      Etapa (610) · 3 estimaciones consecutivas de Nₑ
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {l.muestras_ne.map((m, idx) => (
                        <span key={idx} style={{ background: 'var(--c-gray-bg)', border: '1px solid var(--c-border-strong)', borderRadius: 3, padding: '2px 8px', fontSize: 11.5, fontWeight: 700, color: 'var(--c-text)' }}>
                          M{idx + 1}: {Number(m).toFixed(3)}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--c-muted)', lineHeight: 1.5 }}>
                    {liveCo2.referencia_nombre && <div><TreePineIcon className="ico" size="1em" aria-hidden /> Referencia comparada: <strong>{liveCo2.referencia_nombre}</strong></div>}
                    <div><RadioTowerIcon className="ico" size="1em" aria-hidden /> Origen de trama: <strong>{l.origen === 'hardware' ? 'Hardware físico UNAL' : 'Simulación continua en segundo plano'}</strong> · {new Date(l.created_at).toLocaleTimeString()}</div>
                  </div>
                </>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: 0 }}>Sin telemetría recibida todavía para esta estación.</p>
              )}
            </Modal>
          )
        }

        return (
        <Modal title={detailItem.titulo} onClose={() => setDetailItem(null)} hideCancel>
          <DetailImageCarousel images={detailItem.imagenes ?? []} />
          {detailItem.detalle && <p style={{ fontSize: 14, color: 'var(--c-text)', margin: '0 0 8px' }}>{detailItem.detalle}</p>}
          {detailItem.ubicacion && <p style={{ fontSize: 12.5, color: 'var(--c-muted)', margin: '0 0 12px' }}><MapPinIcon className="ico" size="1em" aria-hidden /> {detailItem.ubicacion}</p>}
          {detailItem.telefono && !detailItem.telefono.includes('*') ? (
            <a
              href={`https://wa.me/${waNumber(detailItem.telefono)}`}
              target="_blank"
              rel="noreferrer"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                background: '#5b34c9', color: '#fff', padding: '10px 18px',
                borderRadius: 999, textDecoration: 'none', fontWeight: 800, fontSize: 14,
              }}
            >
              <PhoneIcon className="ico" size="1em" aria-hidden /> Llamar por WhatsApp
            </a>
          ) : (
            <p style={{ fontSize: 12.5, color: 'var(--c-subtle)', margin: 0 }}>{detailItem.telefono
              ? 'El teléfono está protegido. Usa «Yo te ayudo» y le avisamos por WhatsApp a quien reportó.'
              : 'No hay teléfono registrado para este reporte.'}</p>
          )}
          {liveItem && (() => {
            const tipo = detailItem.editable?.tipo ?? (detailItem.ayuda ? 'punto' : null)
            const est = tipo ? estadoDe(liveItem, tipo) : null
            if (!est) return null
            return (
              <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--c-text)' }}>Estado:</span>
                <span className={`tag ${est.cls}`} style={{ fontSize: 11 }}>{est.label}</span>
              </div>
            )
          })()}
          {(() => {
            const tabla = detailItem.ayuda?.tabla ?? (detailItem.editable ? tablaDeTipo[detailItem.editable.tipo] : null)
            // Los ofrecimientos son ayuda que alguien ofrece: no llevan «Yo te ayudo».
            if (!tabla || tabla === 'ofrecimientos') return null
            const id = detailItem.ayuda?.id ?? detailItem.editable!.id
            return (
              <div style={{ marginTop: 14 }}>
                <div style={{ padding: '10px 12px', background: 'var(--c-tint-3)', border: '1px solid #dcd0f8', borderRadius: 10 }}>
                  <p style={{ margin: 0, fontSize: 12.5, fontWeight: 700, color: 'var(--c-brand-deep-text)' }}>
                    <HandHeartIcon className="ico" size="1em" aria-hidden /> {detailHelpers.length > 0
                      ? `${detailHelpers.length} ${detailHelpers.length === 1 ? 'persona va' : 'personas van'} a ayudar`
                      : 'Nadie se ha ofrecido a ayudar todavía'}
                  </p>
                  {detailHelpers.length > 0 && (
                    <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {detailHelpers.slice(0, 5).map((h: any) => (
                        <div key={h.id} style={{ fontSize: 12, color: 'var(--c-brand-deep-text)' }}>
                          <HandIcon className="ico" size="1em" aria-hidden /> {h.nombre} ·{' '}
                          {h.telefono?.includes('*') ? <span>{h.telefono}</span> : (
                            <a href={`https://wa.me/${waNumber(h.telefono)}`} target="_blank" rel="noreferrer" style={{ color: 'var(--c-brand-deep-text)', fontWeight: 700 }}>
                              {h.telefono}
                            </a>
                          )}
                        </div>
                      ))}
                      {detailHelpers.length > 5 && <span style={{ fontSize: 11, color: 'var(--c-muted)' }}>y {detailHelpers.length - 5} más…</span>}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => { setHForm({ nombre: '', telefono: '', tipo: 'persona', puntoPin: '' }); setHelpTarget({ tabla, id, titulo: detailItem.titulo }) }}
                  style={{
                    width: '100%', marginTop: 8, background: '#5b34c9', color: '#fff',
                    border: 'none', borderRadius: 10, padding: '11px 16px',
                    fontWeight: 800, fontSize: 14.5, cursor: 'pointer', fontFamily: "'Nunito', sans-serif",
                  }}
                >
                  <HandHeartIcon className="ico" size="1em" aria-hidden /> Yo te ayudo
                </button>
              </div>
            )
          })()}
          {/* 🧾 Evidencias: galería aparte de la foto del reporte (como en eventos) */}
          {(() => {
            const tabla = detailItem.ayuda?.tabla ?? (detailItem.editable ? tablaDeTipo[detailItem.editable.tipo] : null)
            if (tabla !== 'necesidades' || !liveItem) return null
            const id = detailItem.ayuda?.id ?? detailItem.editable!.id
            const evs = (liveItem as any).evidencias ?? []
            return (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--c-border-soft)', paddingTop: 14 }}>
                <p style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--c-text)', margin: '0 0 8px' }}><ReceiptIcon className="ico" size="1em" aria-hidden /> Evidencias</p>
                {evs.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--c-subtle)', margin: '0 0 10px' }}>
                    Aún no hay evidencias. El punto de apoyo a cargo puede adjuntar fotos de su gestión.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
                    {evs.map((ev: any, i: number) => (
                      <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', background: 'var(--c-gray-bg-2)', border: '1px solid var(--c-border)', borderRadius: 10, padding: 8 }}>
                        <SaverImg src={ev.url} alt={ev.descripcion} style={{ width: 72, height: 54, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }} />
                        <span style={{ fontSize: 12.5, color: 'var(--c-text)', flex: 1 }}>{ev.descripcion}</span>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => { setEvForm({ imagen: null, descripcion: '', pin: '' }); setEvidenciaModal({ id, actuales: evs }) }}
                >
                  <PaperclipIcon className="ico" size="1em" aria-hidden /> Adjuntar evidencia
                </button>
              </div>
            )
          })()}
          {detailItem.editable && (
            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', borderTop: '1px solid var(--c-border-soft)', paddingTop: 14 }}>
              <button className="btn btn-outline btn-sm" onClick={() => openEdit(detailItem.editable!)}><PencilIcon className="ico" size="1em" aria-hidden /> Editar reporte</button>
              <button className="btn btn-red btn-sm" onClick={() => openDelete(detailItem.editable!)}><Trash2Icon className="ico" size="1em" aria-hidden /> Eliminar</button>
              <span style={{ fontSize: 11, color: 'var(--c-subtle)', alignSelf: 'center' }}>
                Se pedirá el código que recibiste al publicar.
              </span>
            </div>
          )}
        </Modal>
        )
      })()}

      {/* Editar reporte propio: primero el código, luego dirección + descripción + imagen */}
      {editReport && (
        <Modal
          title={editStep === 'pin' ? `Código para editar: ${editReport.titulo}` : `Editar: ${editReport.titulo}`}
          onClose={() => setEditReport(null)}
          onConfirm={editStep === 'pin' ? continuarEdit : submitEditReport}
          confirmLabel={editStep === 'pin' ? 'Continuar' : 'Guardar cambios'}
          hideCancel
        >
          {editStep === 'pin' ? (
            <>
              <p style={{ fontSize: 12.5, color: 'var(--c-muted)', margin: '0 0 12px' }}>
                Ingresa el {editReport.tipo === 'dano' ? 'número de radicado' : 'código de 4 dígitos'} que se te dio al publicar.
              </p>
              <div className="form-group">
                <label className="form-label">{editReport.tipo === 'dano' ? 'Número de radicado' : 'Código de edición'} <span className="req">*</span></label>
                <input className="form-input" autoFocus value={editForm.pin} onChange={e => setEditForm(p => ({ ...p, pin: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') continuarEdit() }}
                  placeholder={editReport.tipo === 'dano' ? 'DA000000' : '····'} maxLength={32}
                  style={{ letterSpacing: 6, fontFamily: 'monospace', fontSize: 15 }} />
              </div>
            </>
          ) : (
            <>
              {editEsPunto ? (
                <>
                  <div className="alert-blue" style={{ fontSize: 12.5, marginBottom: 12 }}>
                    <StoreIcon className="ico" size="1em" aria-hidden /> Editaste con el PIN de un punto de apoyo: solo puedes actualizar el
                    estado del reporte. El nombre y la descripción no se pueden cambiar.
                  </div>
                  {ESTADOS_OPCIONES[editReport.tipo] && (
                    <div className="form-group">
                      <label className="form-label">Estado</label>
                      <select className="form-select" value={editForm.estado} onChange={e => setEditForm(p => ({ ...p, estado: e.target.value }))}>
                        {ESTADOS_OPCIONES[editReport.tipo].map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="form-group">
                    <label className="form-label">{editReport.tipo === 'mascota' ? 'Lugar visto' : editReport.tipo === 'vivienda' ? 'Sector / referencia' : 'Dirección'}</label>
                    <input className="form-input" value={editForm.direccion} onChange={e => setEditForm(p => ({ ...p, direccion: e.target.value }))} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Descripción</label>
                    <textarea className="form-input" rows={3} value={editForm.descripcion} onChange={e => setEditForm(p => ({ ...p, descripcion: e.target.value }))} />
                  </div>
                  {ESTADOS_OPCIONES[editReport.tipo] && (
                    <div className="form-group">
                      <label className="form-label">Estado</label>
                      <select className="form-select" value={editForm.estado} onChange={e => setEditForm(p => ({ ...p, estado: e.target.value }))}>
                        {ESTADOS_OPCIONES[editReport.tipo].map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="form-group">
                    <label className="form-label">Foto / imagen</label>
                    <ImageInput value={editForm.imagen ?? undefined} onChange={v => setEditForm(p => ({ ...p, imagen: v ?? null }))} />
                  </div>
                </>
              )}
            </>
          )}
        </Modal>
      )}

      {/* Eliminar reporte propio (PIN o radicado) */}
      {deleteReport && (
        <Modal title={`Eliminar: ${deleteReport.titulo}`} onClose={() => setDeleteReport(null)} onConfirm={submitDeleteReport} confirmLabel="Eliminar definitivamente" confirmClass="btn btn-red">
          <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: '0 0 12px' }}>
            Esta acción borra el reporte del mapa. Quedará registrada en la auditoría.
          </p>
          <div className="form-group">
            <label className="form-label">{deleteReport.tipo === 'dano' ? 'Número de radicado' : 'Código de edición'} <span className="req">*</span></label>
            <input className="form-input" value={deletePin} onChange={e => setDeletePin(e.target.value)}
              placeholder={deleteReport.tipo === 'dano' ? 'DA000000' : '····'} maxLength={32}
              style={{ letterSpacing: 6, fontFamily: 'monospace', fontSize: 15 }} />
          </div>
        </Modal>
      )}

      {/* Aviso: tras 3 intentos fallidos de ubicación */}
      {showLocationWarning && (
        <Modal
          title="Permiso de ubicación necesario"
          onClose={() => setShowLocationWarning(false)}
        >
          <p style={{ fontSize: 14, color: 'var(--c-muted)', margin: 0 }}>
            El navegador no ha podido obtener tu ubicación. Puedes intentarlo de nuevo o continuar
            e ingresar la dirección manualmente.
          </p>
          <div className="alert-yellow" style={{ marginTop: 12 }}>
            Para permitir la ubicación: toca el candado <LockIcon className="ico" size="1em" aria-hidden /> en la barra de direcciones →
            <strong> Permisos → Ubicación → Permitir</strong>, y vuelve a intentar.
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => { setShowLocationWarning(false); geolocate(true) }}
            >
              <RefreshCwIcon className="ico" size="1em" aria-hidden /> Intentar de nuevo
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setShowLocationWarning(false)
                locationAttemptsRef.current = 0
                setLocationAttempts(0)
                setShowReportModal(true)
              }}
            >
              Continuar sin ubicación
            </button>
          </div>
        </Modal>
      )}

      {/* Realizar reporte: modal simplificado (descripción + teléfono + foto) */}
      {showReportModal && (
        <Modal title="Realizar reporte" onClose={() => setShowReportModal(false)} onConfirm={submitReport} confirmLabel="Publicar" confirmDisabled={!aceptoTerminos} hideCancel>
          {pickedLatLng ? (
            <p style={{ fontSize: 12.5, color: 'var(--c-brand-text)', fontWeight: 700, margin: '0 0 8px' }}>
              <MapPinIcon className="ico" size="1em" aria-hidden /> Ubicación capturada correctamente
            </p>
          ) : buscandoUbicacion && (
            <p role="status" style={{ fontSize: 12.5, color: 'var(--c-muted)', fontWeight: 700, margin: '0 0 8px' }}>
              <MapPinIcon className="ico" size="1em" aria-hidden /> Buscando tu ubicación… mientras tanto puedes llenar el formulario.
            </p>
          )}
          <div className="form-group">
            <label className="form-label">Dirección (puedes editarla)</label>
            <input
              className="form-input"
              value={rForm.nombre}
              onChange={e => onReportAddressChange(e.target.value)}
              placeholder="Ej. Barrio La Linda, Manizales"
            />
            <MiniMapPicker
              initial={pickedLatLng ? [pickedLatLng.lat, pickedLatLng.lng] : [center[0], center[1]]}
              point={pickedLatLng}
              onPick={applyMiniPoint}
            />
          </div>
          {!pickedLatLng && !buscandoUbicacion && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              <button type="button" onClick={() => geolocate(false)} className="btn btn-sm btn-outline"><MapPinIcon className="ico" size="1em" aria-hidden /> Usar mi ubicación</button>
            </div>
          )}
          <div className="form-group">
            <label className="form-label">Tipo de ayuda <span style={{ color: 'var(--c-subtle)', fontWeight: 600 }}>(opcional — por defecto "Otro")</span></label>
            <select className="form-select" value={rForm.tipoAyuda} onChange={e => setRForm(p => ({ ...p, tipoAyuda: e.target.value }))}>
              {TIPOS_AYUDA.map(g => (
                <optgroup key={g.group} label={g.group}>
                  {g.items.map(t => (
                    <option key={t.value} value={t.value}>{t.value}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Descripción <span className="req">*</span></label>
            <textarea className="form-input" rows={3} value={rForm.detalles} onChange={e => setRForm(p => ({ ...p, detalles: e.target.value }))} placeholder="Describe tu situación, por ejemplo: se nos acabó el agua potable..." />
          </div>
          <div className="form-group">
            <label className="form-label">Tu teléfono <span className="req">*</span></label>
            <input className="form-input" type="tel" value={rForm.contactoTel} onChange={e => setRForm(p => ({ ...p, contactoTel: e.target.value }))} placeholder="300 123 4567" />
          </div>
          <div className="form-group">
            <label className="form-label">Foto (opcional)</label>
            <ImageInput capture value={rForm.imagen ?? undefined} onChange={v => setRForm(p => ({ ...p, imagen: v ?? null }))} />
          </div>
          <p style={{ fontSize: 11.5, color: 'var(--c-muted)', margin: '4px 0 0', lineHeight: 1.45 }}>
            <strong>Privacidad (Ley 1581 de 2012):</strong> tu teléfono no se publica en el mapa; se usa únicamente para enviarte tu PIN y conectarte con ayuda. Puedes borrar tu reporte con ese PIN.
          </p>
          <AceptaTerminos />
        </Modal>
      )}

      {/* Report need in existing sector */}
      {showNeedModal && (
        <Modal title="+ Reportar necesidad" onClose={() => setShowNeedModal(null)} onConfirm={submitNeed} confirmLabel="Publicar">
          <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: '0 0 12px' }}>
            Sector: <strong>{sectores.find(s => s.id === showNeedModal)?.nombre}</strong>
          </p>
          <div className="form-group">
            <label className="form-label">Tipo de necesidad <span className="req">*</span></label>
            <select className="form-select" value={nForm.tipo} onChange={e => setNForm(p => ({ ...p, tipo: e.target.value }))}>
              {TIPOS_NECESIDAD_GRUPOS.map(g => (
                <optgroup key={g.group} label={g.group}>
                  {g.items.map(t => <option key={t.value} value={t.value}>{t.value}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Cantidad estimada</label>
            <input className="form-input" value={nForm.cantidad} onChange={e => setNForm(p => ({ ...p, cantidad: e.target.value }))} placeholder="Ej. 20 familias" />
          </div>
          <div className="form-group">
            <label className="form-label">Prioridad</label>
            <select className="form-select" value={nForm.prioridad} onChange={e => setNForm(p => ({ ...p, prioridad: e.target.value as any }))}>
              <option value="alta">Alta</option>
              <option value="media">Media</option>
              <option value="baja">Baja</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Detalles</label>
            <textarea className="form-input" value={nForm.detalles} onChange={e => setNForm(p => ({ ...p, detalles: e.target.value }))} />
          </div>
          <div className="form-group">
            <label className="form-label">Tu nombre <span className="req">*</span></label>
            <input className="form-input" value={nForm.reportado_por} onChange={e => setNForm(p => ({ ...p, reportado_por: e.target.value }))} />
          </div>
          <div className="form-group">
            <label className="form-label">Tu teléfono <span className="req">*</span></label>
            <input className="form-input" type="tel" value={nForm.telefono} onChange={e => setNForm(p => ({ ...p, telefono: e.target.value }))} />
          </div>
        </Modal>
      )}

      {/* Help modal: registro de voluntario para cualquier reporte */}
      {helpTarget && (
        <Modal title={`Yo te ayudo: ${helpTarget.titulo}`} onClose={() => setHelpTarget(null)} onConfirm={submitHelp} confirmLabel="Confirmar ayuda">
          <p style={{ fontSize: 13, color: 'var(--c-muted)', margin: '0 0 12px' }}>
            El reporte pasará a <strong>En proceso</strong> con tu contacto. Quien publicó recibirá tu
            información por WhatsApp para coordinar.
          </p>
          <div className="form-group">
            <label className="form-label">¿Quién eres? <span className="req">*</span></label>
            <select
              className="form-select"
              value={hForm.tipo}
              onChange={e => setHForm(p => ({ ...p, tipo: e.target.value as 'persona' | 'punto' }))}
            >
              <option value="persona">Persona / voluntario</option>
              <option value="punto">Punto de apoyo</option>
            </select>
          </div>
          {hForm.tipo === 'punto' ? (
            <div className="form-group">
              <label className="form-label">PIN del punto de apoyo <span className="req">*</span></label>
              <input
                className="form-input"
                value={hForm.puntoPin}
                onChange={e => setHForm(p => ({ ...p, puntoPin: e.target.value }))}
                maxLength={10}
                placeholder="····"
                style={{ letterSpacing: 8, fontSize: 20 }}
              />
              <p style={{ fontSize: 11.5, color: 'var(--c-subtle)', margin: '6px 0 0' }}>
                Con este PIN el punto de apoyo quedará a cargo del reporte y podrá editarlo y adjuntar evidencias.
              </p>
            </div>
          ) : (
            <>
              <div className="form-group">
                <label className="form-label">Tu nombre <span className="req">*</span></label>
                <input className="form-input" value={hForm.nombre} onChange={e => setHForm(p => ({ ...p, nombre: e.target.value }))} placeholder="Ej. María Pérez" />
              </div>
              <div className="form-group">
                <label className="form-label">Tu teléfono (WhatsApp) <span className="req">*</span></label>
                <input className="form-input" type="tel" value={hForm.telefono} onChange={e => setHForm(p => ({ ...p, telefono: e.target.value }))} placeholder="300 123 4567" />
              </div>
            </>
          )}
        </Modal>
      )}

      {/* Adjuntar evidencia a un reporte (pide código de edición) */}
      {evidenciaModal && (
        <Modal title="Adjuntar evidencia" onClose={() => setEvidenciaModal(null)} onConfirm={submitEvidencia} confirmLabel="Adjuntar">
          <p style={{ fontSize: 12.5, color: 'var(--c-muted)', margin: '0 0 12px' }}>
            Adjunta una foto de la gestión con su descripción. Se pide el código de edición:
            el PIN del reporte, el PIN del punto de apoyo a cargo o la llave de administrador.
          </p>
          <div className="form-group">
            <label className="form-label">Imagen <span className="req">*</span></label>
            <ImageInput value={evForm.imagen ?? undefined} onChange={v => setEvForm(p => ({ ...p, imagen: v ?? null }))} />
          </div>
          <div className="form-group">
            <label className="form-label">Descripción de la evidencia <span className="req">*</span></label>
            <input className="form-input" value={evForm.descripcion} onChange={e => setEvForm(p => ({ ...p, descripcion: e.target.value }))} placeholder="¿Qué muestra esta foto?" />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Código de edición <span className="req">*</span></label>
            <input className="form-input" value={evForm.pin} onChange={e => setEvForm(p => ({ ...p, pin: e.target.value }))} maxLength={32} placeholder="PIN del reporte, del punto o llave de admin" />
          </div>
        </Modal>
      )}

      {/* Update need modal */}
      {showUpdateModal && (() => {
        const need = necesidades.find(n => n.id === showUpdateModal)!
        return (
          <Modal title="Actualizar necesidad" onClose={() => setShowUpdateModal(null)} onConfirm={submitUpdate} confirmLabel="Guardar cambios">
            <div className="form-group">
              <label className="form-label">Nueva cantidad</label>
              <input className="form-input" value={uForm.cantidad} placeholder={need.cantidad} onChange={e => setUForm(p => ({ ...p, cantidad: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">Estado</label>
              <select className="form-select" value={uForm.estado} onChange={e => setUForm(p => ({ ...p, estado: e.target.value as any }))}>
                <option value="requiere">Aún se requiere ayuda</option>
                <option value="atendida">Ya fue resuelta / atendida</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Detalles actualizados</label>
              <textarea className="form-input" value={uForm.detalles} placeholder={need.descripcion} onChange={e => setUForm(p => ({ ...p, detalles: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">Código de edición (PIN o llave de admin) <span className="req">*</span></label>
              <input className="form-input" value={uForm.pin} onChange={e => setUForm(p => ({ ...p, pin: e.target.value }))} maxLength={32} placeholder="····" style={{ letterSpacing: 8, fontSize: 20 }} />
            </div>
          </Modal>
        )
      })()}

      {pinResult || radicadoResult ? <PinModal pin={pinResult ?? undefined} radicado={radicadoResult ?? undefined} onClose={() => { setPinResult(null); setRadicadoResult(null) }} /> : null}

      {/* Popup temporal de confirmación (se autodespide a los 4s) */}
      {toast && (
        <div className={`map-toast ${toast.tone === 'error' ? 'map-toast-error' : ''}`}>
          {toast.msg}
        </div>
      )}

      {/* Chatbot Sísmico — popup flotante del bot (pantalla completa en móvil) */}
      <ChatbotWidget ciudad={ciudad} store={store} />
    </div>
  )
}
