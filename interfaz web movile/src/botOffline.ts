/**
 * Sísmico sin conexión: reglas simples, sin IA (el mismo archivo vive en
 * "interfaz web" e "interfaz web movile"; mantén ambos iguales).
 *
 * - Entiende lo básico: pedir ayuda, reportar daños, qué hacer, números de
 *   emergencia y puntos de apoyo cercanos (de los datos guardados).
 * - Si las palabras clave no alcanzan, clasifica el tipo comparando el texto
 *   con los reportes ya cargados en el teléfono (los usa como ejemplos).
 * - Arma el reporte paso a paso y, al confirmar, el chat lo guarda con el
 *   store: sin red queda en la cola y se envía solo al volver la señal.
 */

export type ClaseReporte = 'necesidad' | 'dano'

export interface Borrador {
  clase: ClaseReporte
  tipo: string
  descripcion?: string
  telefono?: string
  direccion?: string
}

export type EstadoBot =
  | { paso: 'libre' }
  | { paso: 'descripcion' | 'telefono' | 'lugar' | 'confirmar'; b: Borrador }

export interface Lugar { nombre: string; direccion?: string; telefono?: string; lat: number; lng: number }

export interface ContextoBot {
  /** Reportes ya cargados: sirven de ejemplos para clasificar. */
  ejemplos: { tipo: string; descripcion: string }[]
  lugares: Lugar[]
  ubicacion?: { lat: number; lng: number } | null
}

export interface Respuesta { reply: string; estado: EstadoBot; guardar?: Borrador }

export const LIBRE: EstadoBot = { paso: 'libre' }

export const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

const has = (t: string, re: RegExp) => re.test(t)

// Orden importa: lo más grave primero.
const TIPOS: [string, RegExp][] = [
  ['Maquinaria y rescate', /atrapad|sepultad|enterrad|rescate|debajo de|bajo los escombros|no pueden? salir/],
  ['Servicios médicos', /herid|sangr|medic|doctor|ambulanc|fractur|inconscien|no respira|embaraz|insulina|dolor|enferm/],
  ['Comida y agua', /agua|comida|aliment|hambre|\bsed\b|mercado|leche|panal|bebe tiene hambre/],
  ['Refugio y abrigo', /refugio|albergue|donde dormir|carpa|cobij|frio|abrigo|ropa|sin casa|quedamos en la calle/],
  ['Escombros', /escombro|remover|retirar|limpiar/],
  ['Atención psicosocial', /ansiedad|miedo|panico|crisis|psicolog|triste|llor|nervios/],
  ['Transporte', /transporte|evacuar|llevar(me|nos)? a|vehiculo|carro/],
  ['Mascotas', /perro|gato|mascota/],
]
// Sin "casa"/"techo"/"edificio" sueltos: "necesito agua en mi casa" es una necesidad, no un daño.
const DANO = /grieta|fisura|agriet|colaps|derrumb|se cayo|se callo|pared|muro|estructur|dan(o|ada|ado)s?\b|inclinad/
const VITAL = /atrapad|herid|sangr|inconscien|no respira|fuego|incendi|\bgas\b|fuga|explosion/
const SI = /^(si|s|claro|dale|ok|listo|correcto|guardalo|guardar|confirmo|de una|eso)\b/
const NO = /^(no|nop|cancela|cancelar|olvidalo|mejor no)\b/
const CANCELAR = /\b(cancela|cancelar|olvidalo|salir|empezar de nuevo)\b/

export const MENU =
  'Estoy sin conexión, pero puedo ayudarte con lo básico:\n' +
  '• Pedir ayuda (agua, comida, médico, rescate, refugio…)\n' +
  '• Reportar daños en tu casa\n' +
  '• Qué hacer en un sismo y números de emergencia\n' +
  '• Puntos de apoyo cercanos (de lo último guardado)\n' +
  'Cuéntame qué pasa. Lo que reportes queda guardado y se envía solo cuando vuelva la señal.'

const CONSEJOS =
  'Durante el sismo: agáchate, cúbrete y sujétate; aléjate de ventanas. Después: sal con cuidado, ' +
  'no uses ascensores, cierra el gas y la luz si hay daños, no entres a edificaciones agrietadas, ' +
  'prepárate para réplicas y usa el teléfono solo para lo urgente.'

const NUMEROS =
  'Emergencias: 123 · Bomberos: 119 · Cruz Roja: 132 · Defensa Civil: 144. ' +
  'Las llamadas de emergencia suelen funcionar aunque no tengas datos.'

const AVISO_VITAL = '🚨 Si hay riesgo para la vida, llama al 123 (o al 119 bomberos) ahora: las llamadas de emergencia suelen salir aunque no haya datos.\n'

/** Trigramas de caracteres para comparar textos parecidos. */
function trigramas(s: string): Set<string> {
  const t = ` ${norm(s)} `
  const out = new Set<string>()
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3))
  return out
}

function similitud(a: Set<string>, b: Set<string>): number {
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter || 1)
}

/** Tipo de necesidad: primero palabras clave; si no, el reporte guardado más parecido. */
export function clasificar(texto: string, ejemplos: ContextoBot['ejemplos']): { tipo: string; ejemplo?: string } {
  const t = norm(texto)
  for (const [tipo, re] of TIPOS) if (re.test(t)) return { tipo }
  const q = trigramas(texto)
  let mejor = { tipo: 'Otro', ejemplo: undefined as string | undefined, s: 0 }
  for (const e of ejemplos) {
    if (!e.descripcion || e.tipo === 'Otro') continue
    const s = similitud(q, trigramas(e.descripcion))
    if (s > mejor.s) mejor = { tipo: e.tipo, ejemplo: e.descripcion, s }
  }
  // shortcut: umbral fijo 0.25 elegido a ojo; calibrarlo con reportes reales si clasifica mal.
  return mejor.s >= 0.25 ? { tipo: mejor.tipo, ejemplo: mejor.ejemplo } : { tipo: 'Otro' }
}

export function extraerTelefono(texto: string): string | undefined {
  const m = texto.replace(/[\s().-]/g, '').match(/(?:\+?57)?(3\d{9}|\d{7,10})/)
  return m?.[1]
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r)
  const y = (b.lat - a.lat) * r
  return Math.sqrt(x * x + y * y) * 6371
}

function lugaresCercanos(ctx: ContextoBot): string {
  if (!ctx.lugares.length) return 'No tengo puntos de apoyo guardados en este teléfono. Cuando vuelva la señal se actualizan.'
  const orden = ctx.ubicacion
    ? [...ctx.lugares].sort((a, b) => km(ctx.ubicacion!, a) - km(ctx.ubicacion!, b))
    : ctx.lugares
  const lista = orden.slice(0, 3).map(l => {
    const d = ctx.ubicacion ? ` (${km(ctx.ubicacion, l).toFixed(1)} km)` : ''
    return `• ${l.nombre}${d}${l.direccion ? ` — ${l.direccion}` : ''}${l.telefono ? ` · ${l.telefono}` : ''}`
  })
  return `${ctx.ubicacion ? 'Los más cercanos' : 'Algunos puntos'} según lo último guardado:\n${lista.join('\n')}`
}

function resumen(b: Borrador): string {
  return [
    b.clase === 'dano' ? '🏚️ Reporte de daños' : `🆘 Necesito ayuda: ${b.tipo}`,
    `📝 ${b.descripcion}`,
    `📍 ${b.direccion}`,
    `📞 ${b.telefono}`,
  ].join('\n')
}

/** Pide el dato que falte o, si está completo, la confirmación. */
function siguiente(b: Borrador, prefijo = ''): Respuesta {
  if (!b.descripcion) return { reply: `${prefijo}Cuéntame en una frase qué pasa.`, estado: { paso: 'descripcion', b } }
  if (!b.telefono) return { reply: `${prefijo}¿A qué número te pueden contactar? (puede ser de un vecino)`, estado: { paso: 'telefono', b } }
  if (!b.direccion) return { reply: `${prefijo}¿Dónde estás? Dime el barrio o la dirección.`, estado: { paso: 'lugar', b } }
  return { reply: `${prefijo}Esto es lo que voy a guardar:\n${resumen(b)}\n¿Lo guardo? (sí / no)`, estado: { paso: 'confirmar', b } }
}

/** Un mensaje genérico ("quiero reportar") no sirve como descripción. */
const esGenerico = (t: string) => t.length < 18 || /^(quiero|necesito|deseo) (reportar|hacer un reporte|pedir ayuda|ayuda)\b/.test(t)

export function responder(texto: string, estado: EstadoBot, ctx: ContextoBot): Respuesta {
  const t = norm(texto)

  if (estado.paso !== 'libre' && CANCELAR.test(t)) {
    return { reply: 'Listo, cancelé ese reporte. ¿En qué más te ayudo?', estado: LIBRE }
  }

  if (estado.paso === 'confirmar') {
    if (SI.test(t)) return { reply: '', estado: LIBRE, guardar: estado.b }
    if (NO.test(t)) return { reply: 'No lo guardé. Si quieres, empieza de nuevo contándome qué pasa.', estado: LIBRE }
    return { reply: 'Responde «sí» para guardarlo o «no» para cancelarlo.', estado }
  }
  if (estado.paso === 'descripcion') {
    const b = { ...estado.b, descripcion: texto.trim() }
    if (b.clase === 'necesidad' && b.tipo === 'Otro') b.tipo = clasificar(texto, ctx.ejemplos).tipo
    b.telefono ??= extraerTelefono(texto)
    return siguiente(b, VITAL.test(t) ? AVISO_VITAL : '')
  }
  if (estado.paso === 'telefono') {
    const tel = extraerTelefono(texto)
    if (!tel) return { reply: 'No entendí el número. Escríbelo con dígitos, por ejemplo 300 123 4567.', estado }
    return siguiente({ ...estado.b, telefono: tel })
  }
  if (estado.paso === 'lugar') {
    return siguiente({ ...estado.b, direccion: texto.trim() })
  }

  // ── Conversación libre ──
  if (has(t, /numero|telefono de emergencia|a quien llam|linea de emergencia/)) return { reply: NUMEROS, estado: LIBRE }
  if (has(t, /(donde|cerca|cercan|hay).*(punto|apoyo|albergue|acopio|refugio|centro)|puntos? de apoyo/)) {
    return { reply: lugaresCercanos(ctx), estado: LIBRE }
  }
  const vital = VITAL.test(t)
  const telefono = extraerTelefono(texto)
  if (DANO.test(t) && !has(t, /atrapad|herid/)) {
    return siguiente({ clase: 'dano', tipo: 'Daños', descripcion: esGenerico(t) ? undefined : texto.trim(), telefono }, vital ? AVISO_VITAL : '')
  }
  const { tipo, ejemplo } = clasificar(texto, ctx.ejemplos)
  if (tipo !== 'Otro' || has(t, /reportar|necesit|ayud|auxilio|socorro/)) {
    if (has(t, /^(hola|ayuda|que puedes|menu)\b/) && tipo === 'Otro' && t.length < 25) return { reply: MENU, estado: LIBRE }
    const nota = ejemplo ? `Lo clasifiqué como «${tipo}» porque se parece a otros reportes guardados.\n` : ''
    return siguiente({ clase: 'necesidad', tipo, descripcion: esGenerico(t) ? undefined : texto.trim(), telefono }, (vital ? AVISO_VITAL : '') + nota)
  }
  if (has(t, /que (hago|debo|hacer)|consejo|replica|temblor|sismo|terremoto|como me protejo/)) return { reply: CONSEJOS, estado: LIBRE }
  return { reply: MENU, estado: LIBRE }
}
