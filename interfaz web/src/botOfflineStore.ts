/**
 * Une Sísmico sin conexión (botOffline.ts) con los datos y la cola del store.
 * Mismo archivo en "interfaz web" e "interfaz web movile"; mantén ambos iguales.
 */
import type { Store } from './store'
import { PENDIENTE } from './offline'
import type { Borrador, ContextoBot } from './botOffline'

type Punto = { lat: number; lng: number }

const CENTRO_CIUDAD: Record<string, Punto> = {
  Manizales: { lat: 5.0703, lng: -75.5138 },
  Riosucio: { lat: 5.4167, lng: -75.7 },
  Pereira: { lat: 4.8133, lng: -75.6961 },
  Cali: { lat: 3.4516, lng: -76.532 },
  'Quibdó': { lat: 5.6942, lng: -76.6583 },
  'Norte del Valle': { lat: 3.9, lng: -76.0 },
  Armenia: { lat: 4.5339, lng: -75.6811 },
}

/** Lo que el bot puede usar sin red: reportes guardados como ejemplos y lugares de apoyo. */
export function contextoBot(store: Store, ubicacion: Punto | null): ContextoBot {
  return {
    ejemplos: store.necesidades.map(n => ({ tipo: n.tipo, descripcion: n.descripcion })),
    lugares: [...store.puntosApoyo, ...store.centros.filter(c => c.estado !== 'cerrado')]
      .map(l => ({ nombre: l.nombre, direccion: l.direccion, telefono: l.telefono, lat: l.lat, lng: l.lng })),
    ubicacion,
  }
}

/** GPS del teléfono (funciona sin datos). null si no hay permiso o tarda más de 8 s. */
export function ubicacionGps(): Promise<Punto | null> {
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 5 * 60_000 },
    )
  })
}

/** ¿El mensaje pide algo que depende de dónde está la persona? Solo entonces se manda su ubicación al bot (Ley 1581: mínimo necesario). */
export function pideCercania(texto: string): boolean {
  const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  return /\b(cerca|cerquita|cercan[oa]s?|lejos|distancia|como llego|como (puedo )?llegar|a cuanto (queda|esta)|cuanto (me )?(demoro|tardo)|ruta (a|hacia))\b/.test(t)
}

/** Ubicación para el bot, esperando como máximo `esperaMs` (el GPS puede tardar o estar sin permiso). */
export async function ubicacionParaBot(texto: string, esperaMs = 2500): Promise<Punto | null> {
  if (!pideCercania(texto)) return null
  return Promise.race([ubicacionGps(), new Promise<null>(r => setTimeout(() => r(null), esperaMs))])
}

/** Guarda el reporte con el store (sin red queda en la cola) y devuelve el mensaje para el chat. */
export async function guardarReporte(store: Store, ciudad: string, b: Borrador, ubicacion: Punto | null): Promise<string> {
  const { lat, lng } = ubicacion ?? CENTRO_CIUDAD[ciudad] ?? CENTRO_CIUDAD.Manizales
  const fecha = new Date().toISOString()
  const descripcion = b.descripcion ?? ''
  const telefono = b.telefono ?? ''
  const direccion = b.direccion ?? ''

  let codigo: string | undefined
  if (b.clase === 'dano') {
    codigo = await store.addDano({
      ciudad, tipo_inmueble: 'No especificado', direccion, lat, lng,
      habitado: 'si', nivel_percibido: 'moderado', descripcion, imagen: null, estado: 'pendiente',
      nombre_reportante: 'Persona que reporta', telefono_reportante: telefono, cedula: null,
      fecha, fecha_visita: null, resultado_visita: null, notas_admin: null,
    })
  } else {
    const sector = await store.addSector({
      ciudad, nombre: direccion || 'Reporte de ayuda', barrio: '', lat, lng,
      descripcion, nivel_afectacion: 'leve', estado: 'activo',
      contactos: [{ id: 0, nombre: 'Persona que reporta', telefono, rol: 'Coordinador' }],
    })
    if (sector) {
      codigo = await store.addNecesidad({
        sector_id: sector.id, tipo: b.tipo, descripcion, cantidad: '', prioridad: 'alta', estado: 'requiere',
        responsable: null, reportado_por: 'Persona que reporta', telefono_reporta: telefono, fecha, imagen: null,
      })
    }
  }

  const sinGps = ubicacion ? '' : ' Como no tuve tu GPS, quedó en el centro de la ciudad con la dirección que me diste.'
  if (!codigo) return 'No pude guardar el reporte. Intenta con el botón «Necesito ayuda» del mapa.'
  if (codigo === PENDIENTE) {
    return '📡 Listo, quedó guardado en tu teléfono. Se enviará solo cuando vuelva la señal y verás tu código en las notificaciones (🔔).' + sinGps
  }
  return `✅ Reporte enviado. Tu ${b.clase === 'dano' ? 'número de radicado' : 'código de edición'} es ${codigo}.` + sinGps
}
