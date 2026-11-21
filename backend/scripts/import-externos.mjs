#!/usr/bin/env node
/**
 * import-externos.mjs — Migra los catálogos de tableros ciudadanos
 * (CaliSolidario, Corag, Pereira Responde y Terremoto Colombia) a las tablas
 * de mapa-sismo.
 *
 * Uso (desde backend/):
 *   node scripts/import-externos.mjs plan
 *   node scripts/import-externos.mjs plan  --solo=corag
 *   node scripts/import-externos.mjs apply --solo=corag --limite=50
 *   node scripts/import-externos.mjs apply --cerrar
 *   node scripts/import-externos.mjs estado
 *
 * Claves:
 * - No usa la API del backend: una importación masiva por HTTP dispararía
 *   WhatsApp, auditoría y clasificación con IA. Escribe directo en PostgreSQL.
 * - Es idempotente: la tabla `import_origen` guarda fuente + id de origen →
 *   fila destino y un hash del contenido. Re-ejecutar solo actualiza cambios.
 * - Conserva `created_at` de la fuente (no inunda "Actividad reciente").
 * - Geocodifica con Nominatim (la misma que usa la app) con caché en disco y
 *   límite de 1 petición/segundo.
 *
 * Variables:
 *   CATALOGOS_EXTERNOS  carpeta con <fuente>/catalog.json
 *   NOMINATIM_UA        User-Agent para Nominatim (pon uno con contacto real)
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const DIR = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(DIR, '../..');
const CACHE = resolve(DIR, 'cache');
const GEO_CACHE = resolve(CACHE, 'geocode.json');

// ── Alcance ────────────────────────────────────────────────────────────────
const CIUDADES = {
  cali: { etiqueta: 'Cali', geo: 'Cali, Valle del Cauca, Colombia', lat: 3.4516, lng: -76.532, radioKm: 18 },
  pereira: { etiqueta: 'Pereira', geo: 'Pereira, Risaralda, Colombia', lat: 4.8133, lng: -75.6961, radioKm: 15 },
  manizales: { etiqueta: 'Manizales', geo: 'Manizales, Caldas, Colombia', lat: 5.0703, lng: -75.5138, radioKm: 15 },
  armenia: { etiqueta: 'Armenia', geo: 'Armenia, Quindío, Colombia', lat: 4.5339, lng: -75.6811, radioKm: 15 },
  quibdo: { etiqueta: 'Quibdó', geo: 'Quibdó, Chocó, Colombia', lat: 5.6942, lng: -76.6583, radioKm: 20 },
  riosucio: { etiqueta: 'Riosucio', geo: 'Riosucio, Caldas, Colombia', lat: 5.4167, lng: -75.7, radioKm: 12 },
  norte_valle: { etiqueta: 'Norte del Valle', geo: 'Valle del Cauca, Colombia', lat: 4.15, lng: -76.05, radioKm: 55 },
};

const EXTERNOS = [
  'yumbo', 'jamund', 'palmira', 'buenaventura', 'candelaria', 'dagua', 'roldanillo',
  'el cairo', 'la cumbre', 'vijes', 'dosquebradas', 'santa rosa de cabal',
  'la virginia', 'cartago', 'tulua', 'tuluá', 'buga', 'medell', 'bogot',
  'ibagu', 'barranquilla', 'cartagena', 'chinchin', 'quimbaya', 'quind',
];

// ── Mapeo de categorías → tipos canónicos de mapa-sismo ────────────────────
const MAPA_NECESIDAD = {
  agua: 'Comida y agua', alimentos: 'Comida y agua',
  medicamentos: 'Servicios médicos', salud: 'Servicios médicos',
  albergue: 'Refugio y abrigo', refugio: 'Refugio y abrigo',
  cobijas_colchones: 'Refugio y abrigo', ropa: 'Refugio y abrigo',
  herramientas: 'Maquinaria y rescate', rescate: 'Maquinaria y rescate',
  reconstruccion: 'Escombros', escombros: 'Escombros', estructural: 'Escombros',
  mano_de_obra: 'Voluntariado', voluntariado: 'Voluntariado',
  mascotas: 'Mascotas', transporte: 'Transporte',
  higiene: 'Otro', aseo: 'Otro', panales: 'Otro', acopio: 'Otro', sustento: 'Otro',
  otro: 'Otro',
};
const MAPA_OFRECIMIENTO = {
  ...MAPA_NECESIDAD,
  higiene: 'Otros', aseo: 'Otros', panales: 'Otros', acopio: 'Otros', sustento: 'Otros', otro: 'Otros',
};

// ── Argumentos ─────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const MODO = (argv.find((a) => !a.startsWith('--')) ?? 'plan').toLowerCase();
const val = (n, d = null) => {
  const i = argv.indexOf(`--${n}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${n}=`));
  return eq ? eq.split('=')[1] : d;
};
const flag = (n) => argv.includes(`--${n}`) || val(n, 'false') === 'true';
const SOLO = val('solo') ? val('solo').split(',').map((s) => s.trim()) : null;
const LIMITE = val('limite') ? Number(val('limite')) : Infinity;
const GEO_MAX = val('geo-max') ? Number(val('geo-max')) : 700;
const CATALOGOS = resolve(
  RAIZ,
  val('catalogs', process.env.CATALOGOS_EXTERNOS ?? '../../Descargas/Vassago/web_scraper/scanner'),
);

// ── Utilidades ─────────────────────────────────────────────────────────────
const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const trunc = (v, n) => (v == null ? null : String(v).slice(0, n));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hoy = () => new Date().toISOString().slice(0, 10);
const fechaDe = (v) => {
  if (!v) return hoy();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? hoy() : d.toISOString().slice(0, 10);
};
const isoDe = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((a.lat - b.lat) * Math.PI) / 180;
  const dLng = ((a.lng - b.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function ciudadPorCoords(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  let mejor = null;
  for (const [ciudad, c] of Object.entries(CIUDADES)) {
    const km = haversineKm({ lat, lng }, c);
    if (km <= c.radioKm && (!mejor || km < mejor.km)) mejor = { ciudad, km };
  }
  return mejor;
}

function ciudadPorTexto(...textos) {
  const t = textos.filter(Boolean).join(' | ').toLowerCase();
  if (!t.trim()) return null;
  const mapa = [
    // Dosquebradas es área metropolitana de Pereira y no existe como ciudad
    // en mapa-sismo: se agrupa allí para no perder ~40 puntos y mascotas.
    [/dosquebradas/, 'pereira'],
    [/\bpereira\b/, 'pereira'],
    [/\bmanizales\b/, 'manizales'],
    [/\barmenia\b/, 'armenia'],
    [/quibd[oó]/, 'quibdo'],
    [/riosucio/, 'riosucio'],
    [/cartago|tulu[aá]|buga|norte del valle/, 'norte_valle'],
    [/\bcali\b/, 'cali'],
  ];
  for (const [re, ciudad] of mapa) if (re.test(t)) return ciudad;
  return null;
}

/** Ciudad de una fila. Coordenadas → texto → valor por defecto de la fuente. */
function clasificar(lat, lng, textos, defecto = 'sin_dato') {
  const coords = ciudadPorCoords(lat, lng);
  if (coords) return coords.ciudad;
  const texto = ciudadPorTexto(...textos);
  if (texto) return texto in CIUDADES ? texto : 'externa';
  const t = textos.filter(Boolean).join(' ').toLowerCase();
  if (EXTERNOS.some((m) => t.includes(m))) return 'externa';
  return defecto;
}

function inferirTipo(texto) {
  const t = norm(texto);
  if (/\b(agua|aliment|comida|mercado|viveres)\b/.test(t)) return 'Comida y agua';
  if (/medicament|medicin|farmacia|droga|salud|medic|psicolog|hospital|sangre/.test(t))
    return 'Servicios médicos';
  if (/panal|aseo|higiene/.test(t)) return 'Otro';
  if (/ropa|cobija|colchon|abrigo|refugio|carpa|manta|sabana/.test(t)) return 'Refugio y abrigo';
  if (/herramienta|casco|linterna|pala|rescate|maquinaria|guante/.test(t)) return 'Maquinaria y rescate';
  if (/escombro|derrumbe|remoci|cascajo|material/.test(t)) return 'Escombros';
  if (/mascota|perro|gato|animal/.test(t)) return 'Mascotas';
  if (/transporte|vehiculo|camion|bus/.test(t)) return 'Transporte';
  if (/voluntari|mano de obra|manos/.test(t)) return 'Voluntariado';
  return 'Otro';
}

const conFuente = (texto, label, url) => {
  const cuerpo = String(texto ?? '').trim();
  const fuente = `— Fuente: ${label}${url ? ` · ${url}` : ''}`;
  return cuerpo ? `${cuerpo}\n\n${fuente}` : fuente;
};

/**
 * `visitor_id` de una fila importada. Algunos ids de origen (Corag usa slugs
 * largos) superan los 64 caracteres de la columna: en ese caso se guarda un
 * hash estable. La trazabilidad exacta vive en `import_origen.origen_id`.
 */
function visitante(prefijo, fuente, origenId) {
  const base = `ext:${prefijo ? `${prefijo}:` : ''}${fuente}:${origenId}`;
  if (base.length <= 64) return base;
  return `ext:${prefijo ? `${prefijo}:` : ''}${fuente}:${sha(String(origenId)).slice(0, 40)}`.slice(0, 64);
}

// ── Geocodificación ────────────────────────────────────────────────────────
let geoCache = {};
if (existsSync(GEO_CACHE)) {
  try {
    geoCache = JSON.parse(readFileSync(GEO_CACHE, 'utf8'));
  } catch {
    geoCache = {};
  }
}
const GEO_REV_CACHE = resolve(CACHE, 'geocode-reverse.json');
let geoRevCache = {};
if (existsSync(GEO_REV_CACHE)) {
  try {
    geoRevCache = JSON.parse(readFileSync(GEO_REV_CACHE, 'utf8'));
  } catch {
    geoRevCache = {};
  }
}
let geoLlamadas = 0;
let geoFallos = 0;
let revLlamadas = 0;
const REV_MAX = val('rev-max') ? Number(val('rev-max')) : 800;

function guardarGeo() {
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(GEO_CACHE, JSON.stringify(geoCache, null, 0));
  writeFileSync(GEO_REV_CACHE, JSON.stringify(geoRevCache, null, 0));
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function geocodificar(consulta, ciudad) {
  const clave = `${ciudad}|${consulta}`;
  if (clave in geoCache) return geoCache[clave];
  if (geoLlamadas >= GEO_MAX) return null;

  const c = CIUDADES[ciudad];
  const q = `${consulta}, ${c.geo}`;
  geoLlamadas++;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=es&q=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': process.env.NOMINATIM_UA ?? 'Mozilla/5.0 (mapa-sismo import)' } },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const hit = Array.isArray(data) ? data[0] : null;
    if (hit) {
      const lat = Number(hit.lat);
      const lng = Number(hit.lon);
      // Rechaza resultados que caen fuera del área de la ciudad.
      if (haversineKm({ lat, lng }, c) <= c.radioKm * 1.6) {
        geoCache[clave] = { lat, lng, display: hit.display_name };
      } else {
        geoCache[clave] = null;
      }
    } else {
      geoCache[clave] = null;
    }
  } catch (e) {
    geoFallos++;
    console.warn(`  ! geocode "${consulta}": ${e.message}`);
    geoCache[clave] = null;
  }
  if (geoLlamadas % 20 === 0) guardarGeo();
  await dormir(1100);
  return geoCache[clave];
}

const GEO_INUTIL = /ubicaci[oó]n por coordinar|donde se requiera|cualquiera|donde sea|escribir|virtual|sin direcci[oó]n/i;

/** Geocodificación inversa: coordenada → calle/barrio/comuna/municipio. */
async function reversa(lat, lng) {
  const clave = `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
  if (clave in geoRevCache) return geoRevCache[clave];
  if (revLlamadas >= REV_MAX) return null;
  revLlamadas++;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=es&lat=${lat}&lon=${lng}`,
      { headers: { 'User-Agent': process.env.NOMINATIM_UA ?? 'Mozilla/5.0 (mapa-sismo import)' } },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const a = j.address ?? {};
    const via = [a.road, a.house_number].filter(Boolean).join(' ');
    geoRevCache[clave] = {
      via,
      barrio: a.neighbourhood || a.suburb || a.quarter || null,
      comuna: /comuna|corregimiento/i.test(a.city_district ?? '') ? a.city_district : a.borough || null,
      municipio: a.municipality || a.city || a.town || a.village || null,
      display: j.display_name ?? null,
    };
  } catch (e) {
    geoFallos++;
    console.warn(`  ! reversa ${clave}: ${e.message}`);
    geoRevCache[clave] = null;
  }
  if (revLlamadas % 20 === 0) guardarGeo();
  await dormir(1100);
  return geoRevCache[clave];
}

function etiquetaUbicacion(rev) {
  if (!rev) return null;
  const partes = [rev.via, rev.barrio, rev.comuna && rev.comuna !== rev.barrio ? rev.comuna : null].filter(Boolean);
  return trunc(partes.join(' · ') || rev.display, 200);
}

async function ubicar(item) {
  if (item.lat != null && item.lng != null) return true;
  const ciudad = item.payload.ciudad;
  for (const cand of item.geo ?? []) {
    if (!cand || GEO_INUTIL.test(cand)) continue;
    const hit = await geocodificar(String(cand).trim().slice(0, 180), ciudad);
    if (hit) {
      item.lat = hit.lat;
      item.lng = hit.lng;
      return true;
    }
  }
  return false;
}

// ── Constructores por fuente ───────────────────────────────────────────────
function cargar(nombre) {
  const ruta = resolve(CATALOGOS, nombre, 'catalog.json');
  if (!existsSync(ruta)) throw new Error(`no existe ${ruta}`);
  return JSON.parse(readFileSync(ruta, 'utf8'));
}

function nuevoContador() {
  return { total: 0, fuera: 0, duplicado: 0, sinUbicacion: 0 };
}
function omitir(cont, motivo) {
  cont.total++;
  if (motivo === 'fuera de ciudad') cont.fuera++;
  else if (motivo === 'duplicado entre fuentes') cont.duplicado++;
}

function itemsCalisolidario(d, cont) {
  const items = [];
  for (const r of d.reports ?? []) {
    const ciudad = clasificar(null, null, [r.barrio, r.comuna, r.address, r.zone], 'cali');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    const titulo = trunc(r.title || (r.kind === 'need' ? 'Necesidad' : 'Ofrecimiento'), 200);
    const descripcion = r.description ?? '';
    const base = {
      fuente: 'calisolidario',
      origenId: r.id,
      url: r.url,
      label: 'CaliSolidario',
      barrio: r.barrio ?? null,
      lugar: r.barrio || r.address || r.comuna || CIUDADES[ciudad].etiqueta,
      geo: [r.address, r.barrio, r.comuna, r.zone],
      requiereCoords: r.kind === 'need',
      lat: null,
      lng: null,
    };
    const payload =
      r.kind === 'need'
        ? {
            ciudad,
            tipo: MAPA_NECESIDAD[r.category] ?? 'Otro',
            titulo,
            descripcion,
            cantidad: trunc(r.quantity_text, 100),
            prioridad: 'media',
            estado: r.status === 'resolved' ? 'atendida' : 'requiere',
            nombreReporta: 'CaliSolidario',
            telefono: null,
            fecha: fechaDe(r.created_at),
            createdAt: isoDe(r.created_at),
          }
        : {
            ciudad,
            tipo: MAPA_OFRECIMIENTO[r.category] ?? 'Otros',
            titulo,
            descripcion,
            cantidad: trunc(r.quantity_text, 100),
            estado: r.status === 'resolved' ? 'entregado' : 'disponible',
            nombreOfrece: 'CaliSolidario',
            telefono: null,
            fecha: fechaDe(r.created_at),
            createdAt: isoDe(r.created_at),
          };
    items.push({ ...base, entidad: r.kind === 'need' ? 'necesidad' : 'ofrecimiento', payload });
  }
  return items;
}

function itemsCorag(d, cont) {
  const items = [];
  for (const p of d.points ?? []) {
    const ciudad = clasificar(p.latitude, p.longitude, [p.address, p.neighborhood], 'pereira');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    const titulo = trunc(p.title || 'Ayuda', 200);
    const descripcion = p.description ?? '';
    const recursos = (p.resources ?? []).map((r) => r.label).filter(Boolean).join('; ');
    const base = {
      fuente: 'corag',
      origenId: p.id,
      url: null,
      label: 'Corag · Ayuda Directa',
      barrio: p.neighborhood ?? null,
      lugar: p.neighborhood || p.address || CIUDADES[ciudad].etiqueta,
      geo: [p.address, p.neighborhood],
      requiereCoords: p.type === 'need',
      lat: p.latitude ?? null,
      lng: p.longitude ?? null,
    };
    const prioridad = p.urgency === 'urgent' ? 'alta' : p.urgency === 'stable' ? 'baja' : 'media';
    const cerrado = p.status === 'completed';
    const payload =
      p.type === 'need'
        ? {
            ciudad,
            tipo: MAPA_NECESIDAD[p.category] ?? 'Otro',
            titulo,
            descripcion,
            cantidad: trunc(recursos, 100),
            prioridad,
            estado: cerrado ? 'atendida' : 'requiere',
            nombreReporta: trunc(p.contact_name, 150),
            telefono: trunc(p.contact_whatsapp, 50),
            fecha: fechaDe(p.created_at),
            createdAt: isoDe(p.created_at),
          }
        : {
            ciudad,
            tipo: MAPA_OFRECIMIENTO[p.category] ?? 'Otros',
            titulo,
            descripcion,
            cantidad: trunc(recursos, 100),
            estado: cerrado ? 'entregado' : 'disponible',
            nombreOfrece: trunc(p.contact_name ?? 'Corag', 150),
            telefono: trunc(p.contact_whatsapp, 50),
            fecha: fechaDe(p.created_at),
            createdAt: isoDe(p.created_at),
          };
    items.push({ ...base, entidad: p.type === 'need' ? 'necesidad' : 'ofrecimiento', payload });
  }

  for (const a of d.pet_ads ?? []) {
    const ciudad = clasificar(null, null, [a.city, a.zone, a.location], 'pereira');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    items.push({
      fuente: 'corag',
      origenId: a.id,
      url: a.whatsapp_url ?? null,
      label: 'Corag · Ayuda Directa',
      entidad: 'mascota',
      requiereCoords: true,
      lat: null,
      lng: null,
      geo: [a.location, a.zone, a.city],
      payload: {
        ciudad,
        nombreMascota: trunc(a.name, 100),
        tipoAnimal: a.pet_type === 'cat' ? 'Gato' : a.pet_type === 'dog' ? 'Perro' : 'Otro',
        senas: [a.title, a.breed, a.color, a.description].filter(Boolean).join(' · '),
        imagen: trunc(a.photo, 255),
        lugarVisto: trunc(a.location || a.zone, 150),
        fechaVisto: fechaDe(a.created_at),
        estado: a.ad_type === 'found' ? 'encontrado' : 'perdido',
        nombreReporta: 'Corag',
        telefono: trunc(a.phone, 50) ?? '',
        createdAt: isoDe(a.created_at),
      },
    });
  }
  return items;
}

function itemsPereira(d, cont) {
  const items = [];
  for (const r of d.reports ?? []) {
    const ciudad = 'pereira';
    const titulo = trunc(r.title || r.type_label || 'Reporte', 200);
    const descripcion = [r.description, r.reference].filter(Boolean).join('\n\n');
    if (r.type === 'housing') {
      items.push({
        fuente: 'pereiraresponde',
        origenId: String(r.id),
        url: null,
        label: 'Pereira Responde',
        entidad: 'dano',
        requiereCoords: false,
        lat: r.latitude,
        lng: r.longitude,
        geo: [],
        payload: {
          ciudad,
          tipoInmueble: 'Vivienda',
          direccion: trunc(r.reference || r.area || titulo, 200),
          lat: r.latitude,
          lng: r.longitude,
          nivel: r.risk === 'high' ? 'severo' : 'moderado',
          descripcion,
          imagen: trunc((r.photos ?? [])[0], 255),
          nombreReporta: 'Pereira Responde',
          telefono: '',
          fecha: fechaDe(r.created_at),
          createdAt: isoDe(r.created_at),
          radicado: `PR-${String(r.id).slice(0, 17)}`,
        },
      });
    } else {
      items.push({
        fuente: 'pereiraresponde',
        origenId: String(r.id),
        url: null,
        label: 'Pereira Responde',
        entidad: 'necesidad',
        requiereCoords: false,
        lat: r.latitude,
        lng: r.longitude,
        geo: [],
        barrio: r.area ?? null,
        lugar: r.area || r.reference || titulo,
        payload: {
          ciudad,
          tipo: r.type === 'road' ? 'Escombros' : 'Otro',
          titulo,
          descripcion,
          cantidad: null,
          prioridad: 'media',
          estado: 'requiere',
          nombreReporta: 'Pereira Responde',
          telefono: null,
          fecha: fechaDe(r.created_at),
          createdAt: isoDe(r.created_at),
          imagen: trunc((r.photos ?? [])[0], 255),
        },
      });
    }
  }
  return items;
}

function itemsTerremoto(d, cont) {
  const items = [];
  for (const r of d.reports ?? []) {
    const ciudad = clasificar(r.latitude, r.longitude, [r.place], 'externa');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    const texto = r.needs || '';
    if (r.type === 'building') {
      const nivel = /colaps|derrumb|perdida total|pérdida total/.test(norm(texto))
        ? 'colapso'
        : /grieta|fisura|cuarte/.test(norm(texto))
          ? 'moderado'
          : 'moderado';
      items.push({
        fuente: 'terremotocolombia',
        origenId: r.id,
        url: null,
        label: 'Terremoto Colombia',
        entidad: 'dano',
        requiereCoords: false,
        lat: r.latitude,
        lng: r.longitude,
        geo: [],
        payload: {
          ciudad,
          tipoInmueble: 'Vivienda',
          direccion: trunc(r.place || 'Sin dirección', 200),
          lat: r.latitude,
          lng: r.longitude,
          nivel,
          descripcion: texto,
          imagen: trunc(r.photo, 255),
          nombreReporta: 'Terremoto Colombia',
          telefono: '',
          fecha: fechaDe(r.created_at),
          createdAt: isoDe(r.created_at),
          radicado: `TC-${String(r.id).slice(0, 8).toUpperCase()}`,
        },
      });
    } else {
      items.push({
        fuente: 'terremotocolombia',
        origenId: r.id,
        url: null,
        label: 'Terremoto Colombia',
        entidad: 'necesidad',
        requiereCoords: false,
        lat: r.latitude,
        lng: r.longitude,
        geo: [],
        barrio: trunc(r.place, 150),
        lugar: trunc(r.place || 'Sin dirección', 150),
        payload: {
          ciudad,
          tipo: r.type === 'shelter' ? 'Refugio y abrigo' : inferirTipo(texto),
          titulo: trunc(texto || r.type, 200),
          descripcion: texto,
          cantidad: r.affected > 0 ? `Afectados: ${r.affected}` : null,
          prioridad: r.type === 'shelter' ? 'alta' : 'media',
          estado: 'requiere',
          nombreReporta: 'Terremoto Colombia',
          telefono: null,
          fecha: fechaDe(r.created_at),
          createdAt: isoDe(r.created_at),
          imagen: trunc(r.photo, 255),
        },
      });
    }
  }

  for (const a of d.acopio ?? []) {
    const ciudad = clasificar(a.latitude, a.longitude, [a.city, a.address], 'externa');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    const acepta = {
      water: 'Agua', food: 'Alimentos', hygiene: 'Aseo e higiene', blankets: 'Cobijas',
      clothing: 'Ropa', medicines: 'Medicamentos', tools: 'Herramientas',
      medical_supplies: 'Insumos médicos', shelter: 'Albergue', blood: 'Sangre',
    };
    const queRecibe = (a.accepts ?? []).map((x) => acepta[x] ?? x).join(', ');
    items.push({
      fuente: 'terremotocolombia',
      origenId: a.id,
      url: null,
      label: 'Terremoto Colombia',
      entidad: 'centro',
      requiereCoords: false,
      lat: a.latitude,
      lng: a.longitude,
      geo: [],
      payload: {
        ciudad,
        nombre: trunc(a.name, 150),
        organizacion: trunc(a.manager, 150),
        esAcopio: true,
        esSangre: (a.accepts ?? []).includes('blood'),
        esAlojamiento: (a.accepts ?? []).includes('shelter'),
        queRecibe: [queRecibe, a.description].filter(Boolean).join(' · '),
        direccion: trunc(a.address, 200),
        telefono: trunc(a.contact, 50),
        horario: trunc(a.schedule, 150),
        lat: a.latitude,
        lng: a.longitude,
        estado: a.status === 'active' ? 'abierto' : 'cerrado',
      },
    });
  }

  for (const h of d.hospitals ?? []) {
    const ciudad = clasificar(null, null, [h.municipality, h.state, h.address], 'externa');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    items.push({
      fuente: 'terremotocolombia',
      origenId: h.id,
      url: null,
      label: 'Terremoto Colombia',
      entidad: 'punto',
      requiereCoords: true,
      lat: null,
      lng: null,
      geo: [h.address, h.municipality, h.state],
      payload: {
        ciudad,
        nombre: trunc(h.name, 150),
        tipo: 'Hospital',
        direccion: trunc(h.address || h.name, 200),
        telefono: null,
        imagen: null,
      },
    });
  }

  for (const p of d.pets ?? []) {
    const ciudad = clasificar(null, null, [p.last_seen], 'externa');
    if (!(ciudad in CIUDADES)) {
      omitir(cont, 'fuera de ciudad');
      continue;
    }
    const soloLugar = String(p.last_seen ?? '').split(' · ')[0];
    const tel = (String(p.contact ?? '').match(/\+?\d[\d\s().-]{6,}/) ?? [''])[0].trim();
    items.push({
      fuente: 'terremotocolombia',
      origenId: p.id,
      url: null,
      label: 'Terremoto Colombia',
      entidad: 'mascota',
      requiereCoords: true,
      lat: null,
      lng: null,
      geo: [soloLugar],
      payload: {
        ciudad,
        nombreMascota: trunc(p.name, 100),
        tipoAnimal: /gato|fel/i.test(p.species ?? '') ? 'Gato' : /perro|can/i.test(p.species ?? '') ? 'Perro' : 'Otro',
        senas: [p.description, p.breed, p.color].filter(Boolean).join(' · '),
        imagen: trunc(p.photo, 255),
        lugarVisto: trunc(soloLugar, 150),
        fechaVisto: fechaDe(p.created_at),
        estado: p.status === 'found' ? 'encontrado' : 'perdido',
        nombreReporta: 'Terremoto Colombia',
        telefono: trunc(tel, 50) ?? '',
        createdAt: isoDe(p.created_at),
      },
    });
  }
  return items;
}

// ── Construcción del lote ──────────────────────────────────────────────────
function construir() {
  const fuentes = [];
  const huellas = new Set();
  const totales = { total: 0, fuera: 0, duplicado: 0 };

  const agregar = (id, nombre, items, cont) => {
    const filtrados = [];
    for (const it of items) {
      // La huella incluye el lugar: dos "Corte de energía" en direcciones
      // distintas son reportes distintos, no duplicados.
      const lugar =
        it.payload.direccion ||
        it.lugar ||
        (it.lat != null && it.lng != null ? `${it.lat.toFixed(3)},${Number(it.lng).toFixed(3)}` : '');
      // Las coordenadas distinguen reportes que comparten una etiqueta genérica
      // (p. ej. Pereira Responde publica "Ubicación registrada" en casi todos).
      const coords =
        it.lat != null && it.lng != null
          ? `${Number(it.lat).toFixed(4)},${Number(it.lng).toFixed(4)}`
          : '';
      const huella = sha(
        [
          it.entidad,
          it.payload.ciudad,
          norm(lugar),
          coords,
          norm(`${it.payload.titulo ?? it.payload.nombre ?? ''} ${it.payload.descripcion ?? it.payload.senas ?? ''}`),
        ].join('|'),
      );
      if (huellas.has(huella)) {
        cont.duplicado++;
        continue;
      }
      huellas.add(huella);
      filtrados.push({ ...it, huella });
    }
    totales.total += cont.total;
    totales.fuera += cont.fuera;
    totales.duplicado += cont.duplicado;
    fuentes.push({ id, nombre, items: filtrados, cont });
  };

  const activa = (id) => !SOLO || SOLO.includes(id);

  if (activa('cali')) {
    const cont = nuevoContador();
    agregar('cali', 'CaliSolidario', itemsCalisolidario(cargar('calisolidario'), cont), cont);
  }
  if (activa('corag')) {
    const cont = nuevoContador();
    agregar('corag', 'Corag · Ayuda Directa', itemsCorag(cargar('corag'), cont), cont);
  }
  if (activa('pereira')) {
    const cont = nuevoContador();
    agregar('pereira', 'Pereira Responde', itemsPereira(cargar('pereiraresponde'), cont), cont);
  }
  if (activa('terremoto')) {
    const cont = nuevoContador();
    agregar('terremoto', 'Terremoto Colombia', itemsTerremoto(cargar('terremotocolombia'), cont), cont);
  }
  return { fuentes, totales };
}

// ── Base de datos ──────────────────────────────────────────────────────────
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
  const m = env.match(/^DATABASE_URL=(.+)$/m);
  if (!m) throw new Error('Falta DATABASE_URL');
  return m[1].trim();
}

function nuevoPin(usados) {
  let pin;
  do {
    pin = String(Math.floor(1000 + Math.random() * 9000));
  } while (usados.has(pin));
  usados.add(pin);
  return pin;
}

async function cargarContexto(client) {
  const ctx = {
    staging: new Map(),
    pins: new Set(),
    radicados: new Set(),
    sectoresPorVisitante: new Map(),
    sectoresPorNombre: new Map(),
    centros: [],
    puntos: [],
  };
  const st = await client.query(
    'SELECT fuente, origen_id, entidad, destino_tabla, destino_id, destino_aux_id, hash FROM import_origen',
  );
  for (const r of st.rows) {
    ctx.staging.set(`${r.fuente}|${r.origen_id}|${r.entidad}`, r);
  }
  for (const tabla of ['necesidades', 'ofrecimientos', 'puntos_apoyo', 'mascotas_perdidas']) {
    const { rows } = await client.query(`SELECT pin FROM ${tabla} WHERE pin IS NOT NULL`);
    for (const r of rows) ctx.pins.add(r.pin);
  }
  const { rows: rad } = await client.query('SELECT radicado FROM reportes_danos');
  for (const r of rad) ctx.radicados.add(r.radicado);

  const { rows: sec } = await client.query(
    "SELECT id, ciudad, nombre, visitor_id FROM sectores WHERE visitor_id LIKE 'ext:sec:%'",
  );
  for (const s of sec) {
    ctx.sectoresPorVisitante.set(s.visitor_id, s.id);
    ctx.sectoresPorNombre.set(`${s.ciudad}|${norm(s.nombre)}`, s.id);
  }
  const { rows: cen } = await client.query(
    `SELECT nombre, lat, lng FROM centros_acopio WHERE ciudad = ANY($1)`,
    [Object.keys(CIUDADES)],
  );
  ctx.centros = cen.map((c) => ({ norm: norm(c.nombre), lat: Number(c.lat), lng: Number(c.lng) }));
  const { rows: pun } = await client.query(
    `SELECT nombre, lat, lng FROM puntos_apoyo WHERE ciudad = ANY($1)`,
    [Object.keys(CIUDADES)],
  );
  ctx.puntos = pun.map((c) => ({ norm: norm(c.nombre), lat: Number(c.lat), lng: Number(c.lng) }));
  return ctx;
}

function repetidoEn(lista, nombre, lat, lng) {
  const n = norm(nombre);
  for (const c of lista) {
    if (c.norm === n && Number.isFinite(c.lat) && haversineKm({ lat, lng }, c) < 0.3) return true;
  }
  return false;
}

async function asegurarSector(client, ctx, item, nombreBase) {
  const clave = visitante('sec', item.fuente, item.origenId);
  if (ctx.sectoresPorVisitante.has(clave)) return ctx.sectoresPorVisitante.get(clave);
  const ciudad = item.payload.ciudad;
  let nombre = trunc(nombreBase || CIUDADES[ciudad].etiqueta, 150);
  let i = 2;
  while (ctx.sectoresPorNombre.has(`${ciudad}|${norm(nombre)}`)) {
    nombre = `${trunc(nombreBase, 140)} (${i++})`;
  }
  const { rows } = await client.query(
    `INSERT INTO sectores (ciudad, nombre, barrio, lat, lng, descripcion, nivel_afectacion, estado, visitor_id)
     VALUES ($1,$2,$3,$4,$5,$6,'moderado','activo',$7) RETURNING id`,
    [ciudad, nombre, trunc(item.barrio, 150), item.lat, item.lng, `Importado de ${item.label}`, clave],
  );
  const id = rows[0].id;
  ctx.sectoresPorVisitante.set(clave, id);
  ctx.sectoresPorNombre.set(`${ciudad}|${norm(nombre)}`, id);
  return id;
}

async function guardarStaging(client, item, destinoTabla, destinoId, auxId, hash) {
  await client.query(
    `INSERT INTO import_origen (fuente, origen_id, entidad, destino_tabla, destino_id, destino_aux_id, origen_url, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (fuente, origen_id, entidad) DO UPDATE SET
       destino_tabla = EXCLUDED.destino_tabla, destino_id = EXCLUDED.destino_id,
       destino_aux_id = EXCLUDED.destino_aux_id, origen_url = EXCLUDED.origen_url,
       hash = EXCLUDED.hash, actualizado_en = now()`,
    [item.fuente, item.origenId, item.entidad, destinoTabla, destinoId, auxId, trunc(item.url, 255), hash],
  );
}

const TABLA_ENTIDAD = {
  necesidad: 'necesidades',
  ofrecimiento: 'ofrecimientos',
  dano: 'reportes_danos',
  centro: 'centros_acopio',
  punto: 'puntos_apoyo',
  mascota: 'mascotas_perdidas',
};

async function upsert(client, ctx, it) {
  const p = it.payload;
  const clave = `${it.fuente}|${it.origenId}|${it.entidad}`;
  const prev = ctx.staging.get(clave);
  const hash = sha(JSON.stringify(p));
  if (prev && prev.hash === hash) return 'iguales';

  if (it.entidad === 'necesidad') {
    const descripcion = conFuente([p.titulo, p.descripcion].filter(Boolean).join('\n\n'), it.label, it.url);
    let sectorId = prev?.destino_aux_id ?? null;
    if (!sectorId) sectorId = await asegurarSector(client, ctx, it, it.lugar);
    else
      await client.query('UPDATE sectores SET lat=$1, lng=$2, barrio=$3 WHERE id=$4', [
        it.lat, it.lng, trunc(it.barrio, 150), sectorId,
      ]);

    if (prev) {
      await client.query(
        `UPDATE necesidades SET sector_id=$1, tipo=$2, descripcion=$3, fecha=$4, cantidad=$5,
           prioridad=$6, estado=$7, reportado_por=$8, telefono_reporta=$9 WHERE id=$10`,
        [sectorId, p.tipo, descripcion, p.fecha, p.cantidad, p.prioridad, p.estado, p.nombreReporta, p.telefono, prev.destino_id],
      );
      await guardarStaging(client, it, 'necesidades', prev.destino_id, sectorId, hash);
      return 'actualizados';
    }
    const pin = nuevoPin(ctx.pins);
    const { rows } = await client.query(
      `INSERT INTO necesidades (pin, sector_id, tipo, descripcion, imagen, fecha, cantidad, prioridad,
         estado, reportado_por, telefono_reporta, visitor_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13::timestamptz, now())) RETURNING id`,
      [pin, sectorId, p.tipo, descripcion, p.imagen ?? null, p.fecha, p.cantidad, p.prioridad,
        p.estado, p.nombreReporta, p.telefono, visitante('', it.fuente, it.origenId), p.createdAt],
    );
    await guardarStaging(client, it, 'necesidades', rows[0].id, sectorId, hash);
    return 'insertados';
  }

  if (it.entidad === 'ofrecimiento') {
    const descripcion = conFuente([p.titulo, p.descripcion].filter(Boolean).join('\n\n'), it.label, it.url);
    if (prev) {
      await client.query(
        `UPDATE ofrecimientos SET ciudad=$1, tipo=$2, descripcion=$3, cantidad=$4, fecha=$5,
           nombre_ofrece=$6, telefono_ofrece=$7, estado=$8, lat=$9, lng=$10 WHERE id=$11`,
        [p.ciudad, p.tipo, descripcion, p.cantidad, p.fecha, p.nombreOfrece, p.telefono, p.estado, it.lat, it.lng, prev.destino_id],
      );
      await guardarStaging(client, it, 'ofrecimientos', prev.destino_id, null, hash);
      return 'actualizados';
    }
    const pin = nuevoPin(ctx.pins);
    const { rows } = await client.query(
      `INSERT INTO ofrecimientos (pin, ciudad, tipo, descripcion, cantidad, fecha, nombre_ofrece,
         telefono_ofrece, estado, lat, lng, visitor_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13::timestamptz, now())) RETURNING id`,
      [pin, p.ciudad, p.tipo, descripcion, p.cantidad, p.fecha, p.nombreOfrece, p.telefono,
        p.estado, it.lat, it.lng, visitante('', it.fuente, it.origenId), p.createdAt],
    );
    await guardarStaging(client, it, 'ofrecimientos', rows[0].id, null, hash);
    return 'insertados';
  }

  if (it.entidad === 'dano') {
    let radicado = p.radicado;
    let n = 2;
    while (ctx.radicados.has(radicado)) radicado = `${trunc(p.radicado, 15)}-${n++}`;
    ctx.radicados.add(radicado);
    const descripcion = conFuente(p.descripcion, it.label, it.url);
    if (prev) {
      await client.query(
        `UPDATE reportes_danos SET ciudad=$1, tipo_inmueble=$2, direccion=$3, lat=$4, lng=$5,
           nivel_percibido=$6, descripcion=$7, imagen=$8, nombre_reporta=$9, telefono_reporta=$10,
           fecha=$11 WHERE id=$12`,
        [p.ciudad, p.tipoInmueble, p.direccion, it.lat, it.lng, p.nivel, descripcion, p.imagen,
          p.nombreReporta, p.telefono, p.fecha, prev.destino_id],
      );
      await guardarStaging(client, it, 'reportes_danos', prev.destino_id, null, hash);
      return 'actualizados';
    }
    const { rows } = await client.query(
      `INSERT INTO reportes_danos (radicado, ciudad, tipo_inmueble, direccion, lat, lng, habitado,
         nivel_percibido, descripcion, imagen, nombre_reporta, telefono_reporta, estado, fecha,
         visitor_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'si',$7,$8,$9,$10,$11,'pendiente',$12,$13,COALESCE($14::timestamptz, now()))
       RETURNING id`,
      [radicado, p.ciudad, p.tipoInmueble, p.direccion, it.lat, it.lng, p.nivel, descripcion,
        p.imagen, p.nombreReporta, p.telefono, p.fecha, visitante('', it.fuente, it.origenId), p.createdAt],
    );
    await guardarStaging(client, it, 'reportes_danos', rows[0].id, null, hash);
    return 'insertados';
  }

  if (it.entidad === 'centro') {
    if (!prev && repetidoEn(ctx.centros, p.nombre, it.lat, it.lng)) return 'duplicados';
    if (!repetidoEn(ctx.centros, p.nombre, it.lat, it.lng)) {
      ctx.centros.push({ norm: norm(p.nombre), lat: it.lat, lng: it.lng });
    }
    if (prev) {
      await client.query(
        `UPDATE centros_acopio SET ciudad=$1, nombre=$2, organizacion=$3, es_acopio=$4, es_sangre=$5,
           es_alojamiento=$6, que_recibe=$7, direccion=$8, telefono=$9, horario=$10, lat=$11, lng=$12,
           estado=$13 WHERE id=$14`,
        [p.ciudad, p.nombre, p.organizacion, p.esAcopio, p.esSangre, p.esAlojamiento, p.queRecibe,
          p.direccion, p.telefono, p.horario, it.lat, it.lng, p.estado, prev.destino_id],
      );
      await guardarStaging(client, it, 'centros_acopio', prev.destino_id, null, hash);
      return 'actualizados';
    }
    const { rows } = await client.query(
      `INSERT INTO centros_acopio (ciudad, nombre, organizacion, es_acopio, es_sangre, es_alojamiento,
         que_recibe, direccion, telefono, horario, lat, lng, estado)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [p.ciudad, p.nombre, p.organizacion, p.esAcopio, p.esSangre, p.esAlojamiento, p.queRecibe,
        p.direccion, p.telefono, p.horario, it.lat, it.lng, p.estado],
    );
    await guardarStaging(client, it, 'centros_acopio', rows[0].id, null, hash);
    return 'insertados';
  }

  if (it.entidad === 'punto') {
    if (!prev && repetidoEn(ctx.puntos, p.nombre, it.lat, it.lng)) return 'duplicados';
    if (!repetidoEn(ctx.puntos, p.nombre, it.lat, it.lng)) {
      ctx.puntos.push({ norm: norm(p.nombre), lat: it.lat, lng: it.lng });
    }
    if (prev) {
      await client.query(
        `UPDATE puntos_apoyo SET ciudad=$1, nombre=$2, tipo=$3, direccion=$4, telefono=$5, lat=$6, lng=$7
         WHERE id=$8`,
        [p.ciudad, p.nombre, p.tipo, p.direccion, p.telefono, it.lat, it.lng, prev.destino_id],
      );
      await guardarStaging(client, it, 'puntos_apoyo', prev.destino_id, null, hash);
      return 'actualizados';
    }
    const pin = nuevoPin(ctx.pins);
    const { rows } = await client.query(
      `INSERT INTO puntos_apoyo (pin, ciudad, nombre, tipo, direccion, telefono, color, lat, lng,
         visitor_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'#003893',$7,$8,$9, now()) RETURNING id`,
      [pin, p.ciudad, p.nombre, p.tipo, p.direccion, p.telefono, it.lat, it.lng,
        visitante('', it.fuente, it.origenId)],
    );
    await guardarStaging(client, it, 'puntos_apoyo', rows[0].id, null, hash);
    return 'insertados';
  }

  if (it.entidad === 'mascota') {
    if (prev) {
      await client.query(
        `UPDATE mascotas_perdidas SET ciudad=$1, nombre_mascota=$2, tipo_animal=$3, senas=$4,
           imagen=$5, lat=$6, lng=$7, lugar_visto=$8, fecha_visto=$9, estado=$10,
           nombre_reporta=$11, telefono_reporta=$12 WHERE id=$13`,
        [p.ciudad, p.nombreMascota, p.tipoAnimal, p.senas, p.imagen, it.lat, it.lng,
          p.lugarVisto, p.fechaVisto, p.estado, p.nombreReporta, p.telefono, prev.destino_id],
      );
      await guardarStaging(client, it, 'mascotas_perdidas', prev.destino_id, null, hash);
      return 'actualizados';
    }
    const pin = nuevoPin(ctx.pins);
    const { rows } = await client.query(
      `INSERT INTO mascotas_perdidas (pin, ciudad, nombre_mascota, tipo_animal, senas, imagen,
         lat, lng, lugar_visto, fecha_visto, estado, nombre_reporta, telefono_reporta,
         visitor_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15::timestamptz, now()))
       RETURNING id`,
      [pin, p.ciudad, p.nombreMascota, p.tipoAnimal, p.senas, p.imagen, it.lat, it.lng,
        p.lugarVisto, p.fechaVisto, p.estado, p.nombreReporta, p.telefono,
        visitante('', it.fuente, it.origenId), p.createdAt],
    );
    await guardarStaging(client, it, 'mascotas_perdidas', rows[0].id, null, hash);
    return 'insertados';
  }
  throw new Error(`entidad desconocida: ${it.entidad}`);
}

// ── Cierre de lo que ya no aparece ─────────────────────────────────────────
async function cerrarFaltantes(client, ctx, fuentes) {
  let cerrados = 0;
  for (const f of fuentes) {
    for (const entidad of ['necesidad', 'ofrecimiento']) {
      const vigentes = new Set(f.items.filter((i) => i.entidad === entidad).map((i) => i.origenId));
      for (const [k, prev] of ctx.staging) {
        if (!k.startsWith(`${f.id}|`) || !k.endsWith(`|${entidad}`)) continue;
        const origen = k.split('|')[1];
        if (vigentes.has(origen)) continue;
        if (entidad === 'necesidad') {
          const r = await client.query(
            "UPDATE necesidades SET estado='atendida' WHERE id=$1 AND estado='requiere'",
            [prev.destino_id],
          );
          cerrados += r.rowCount;
        } else {
          const r = await client.query(
            "UPDATE ofrecimientos SET estado='entregado' WHERE id=$1 AND estado='disponible'",
            [prev.destino_id],
          );
          cerrados += r.rowCount;
        }
      }
    }
  }
  return cerrados;
}

// ── Plan / ejecución ───────────────────────────────────────────────────────
const POR_ENTIDAD = ['necesidad', 'ofrecimiento', 'dano', 'centro', 'punto', 'mascota'];

function imprimirPlan(fuentes) {
  console.log(`\ncatálogos: ${CATALOGOS}`);
  for (const f of fuentes) {
    const porEntidad = {};
    let sinCoords = 0;
    for (const it of f.items) {
      porEntidad[it.entidad] = (porEntidad[it.entidad] ?? 0) + 1;
      if (it.requiereCoords && it.lat == null) sinCoords++;
    }
    console.log(`\n=== ${f.nombre} ===`);
    console.log(`  importables: ${f.items.length} · ${JSON.stringify(porEntidad)}`);
    console.log(`  omitidos: fuera de ciudad ${f.cont.fuera} · duplicados entre fuentes ${f.cont.duplicado}`);
    console.log(`  requieren geocodificación: ${sinCoords}`);
  }
  const total = fuentes.reduce((n, f) => n + f.items.length, 0);
  console.log(`\ntotal importable: ${total}`);
}

async function main() {
  if (!['plan', 'apply', 'estado', 'deconstruir'].includes(MODO)) {
    console.error(`Modo desconocido: ${MODO}. Usa plan | apply | estado | deconstruir`);
    process.exit(1);
  }
  if (MODO === 'estado') return estado();
  if (MODO === 'deconstruir') return deconstruir();

  const { fuentes } = construir();
  if (!LIMITE || LIMITE !== Infinity) {
    for (const f of fuentes) f.items = f.items.slice(0, LIMITE);
  }
  imprimirPlan(fuentes);
  if (MODO === 'plan') return;

  mkdirSync(CACHE, { recursive: true });
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  const ctx = await cargarContexto(client);
  let cerrados = 0;

  try {
    await client.query('BEGIN');
    for (const f of fuentes) {
      const stats = { insertados: 0, actualizados: 0, iguales: 0, omitidos: 0, duplicados: 0, errores: 0 };
      console.log(`\n▶ ${f.nombre}`);
      let n = 0;
      for (const it of f.items) {
        n++;
        try {
          const ok = await ubicar(it);
          if (!ok && it.requiereCoords) {
            stats.omitidos++;
            continue;
          }
          // Un registro inválido no debe abortar todo el lote.
          await client.query('SAVEPOINT item');
          try {
            stats[await upsert(client, ctx, it)]++;
            await client.query('RELEASE SAVEPOINT item');
          } catch (e) {
            await client.query('ROLLBACK TO SAVEPOINT item');
            throw e;
          }
        } catch (e) {
          stats.errores++;
          console.error(`  ! ${it.fuente}/${it.origenId}: ${e.message}`);
        }
        if (n % 100 === 0) console.log(`  … ${n}/${f.items.length}`);
      }
      console.log(
        `  insertados ${stats.insertados} · actualizados ${stats.actualizados} · iguales ${stats.iguales} · omitidos ${stats.omitidos} · duplicados ${stats.duplicados} · errores ${stats.errores}`,
      );
    }
    if (flag('cerrar')) {
      cerrados = await cerrarFaltantes(client, ctx, fuentes);
      console.log(`\ncerrados por desaparecer de la fuente: ${cerrados}`);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    guardarGeo();
    await client.end();
    console.log(`\ngeocodificación: ${geoLlamadas} consultas nuevas, ${geoFallos} fallos`);
  }
}

async function deconstruir() {
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  let danos = 0;
  let barrios = 0;
  let nombres = 0;
  let sinResultado = 0;

  try {
    await client.query('BEGIN');

    // 1) Daños cuya dirección es genérica ("Ubicación registrada").
    const { rows: ds } = await client.query(`
      SELECT id, lat, lng, direccion FROM reportes_danos
      WHERE visitor_id LIKE 'ext:%'
        AND (direccion IS NULL OR direccion = ''
          OR translate(lower(direccion),'áéíóúñ','aeioun') LIKE 'ubicacion registrada%')`);
    for (const d of ds) {
      const rev = await reversa(d.lat, d.lng);
      const etiqueta = etiquetaUbicacion(rev);
      if (!etiqueta) {
        sinResultado++;
        continue;
      }
      if (etiqueta === d.direccion) continue;
      await client.query('UPDATE reportes_danos SET direccion=$1 WHERE id=$2', [etiqueta, d.id]);
      danos++;
    }

    // 2) Sectores importados sin barrio o con nombre genérico.
    const { rows: ss } = await client.query(`
      SELECT id, ciudad, nombre, barrio, lat, lng FROM sectores
      WHERE visitor_id LIKE 'ext:sec:%'
        AND (barrio IS NULL OR barrio = ''
          OR translate(lower(nombre),'áéíóúñ','aeioun') LIKE 'ubicacion registrada%')`);
    const { rows: todos } = await client.query('SELECT ciudad, lower(nombre) nombre FROM sectores');
    const ocupados = new Map();
    for (const u of todos) {
      if (!ocupados.has(u.ciudad)) ocupados.set(u.ciudad, new Set());
      ocupados.get(u.ciudad).add(u.nombre);
    }

    for (const s of ss) {
      const rev = await reversa(s.lat, s.lng);
      if (!rev) {
        sinResultado++;
        continue;
      }
      const barrio = rev.barrio || rev.comuna || null;
      let nombre = s.nombre;
      if (/ubicaci[oó]n registrada/i.test(s.nombre)) {
        const base = barrio || rev.via || rev.comuna || rev.municipio;
        if (base) {
          nombre = trunc(base, 150);
          const set = ocupados.get(s.ciudad) ?? new Set();
          let i = 2;
          while (set.has(nombre.toLowerCase()) && nombre.toLowerCase() !== s.nombre.toLowerCase()) {
            nombre = `${trunc(base, 140)} (${i++})`;
          }
          set.add(nombre.toLowerCase());
          ocupados.set(s.ciudad, set);
        }
      }
      const nuevoBarrio = !s.barrio && barrio ? barrio : s.barrio;
      if (nombre !== s.nombre || nuevoBarrio !== s.barrio) {
        await client.query('UPDATE sectores SET nombre=$1, barrio=$2 WHERE id=$3', [
          nombre,
          trunc(nuevoBarrio, 150),
          s.id,
        ]);
        if (nuevoBarrio !== s.barrio) barrios++;
        if (nombre !== s.nombre) nombres++;
      }
    }

    await client.query('COMMIT');
    console.log(`\ndaños con dirección reconstruida: ${danos}`);
    console.log(`sectores con barrio completado: ${barrios} · renombrados: ${nombres} · sin resultado: ${sinResultado}`);
    console.log(`geocodificación inversa: ${revLlamadas} consultas nuevas`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    guardarGeo();
    await client.end();
  }
}

async function estado() {
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    const { rows: imp } = await client.query(
      `SELECT fuente, entidad, COUNT(*)::int n FROM import_origen GROUP BY 1,2 ORDER BY 1,2`,
    );
    console.log('import_origen:');
    if (!imp.length) console.log('  (vacío)');
    for (const r of imp) console.log(`  ${r.fuente.padEnd(18)} ${r.entidad.padEnd(14)} ${r.n}`);
    const consultas = [
      ['sectores', 'SELECT ciudad, COUNT(*)::int n FROM sectores GROUP BY 1 ORDER BY 2 DESC'],
      ['necesidades', 'SELECT s.ciudad, COUNT(*)::int n FROM necesidades n JOIN sectores s ON s.id=n.sector_id GROUP BY 1 ORDER BY 2 DESC'],
      ['ofrecimientos', 'SELECT ciudad, COUNT(*)::int n FROM ofrecimientos GROUP BY 1 ORDER BY 2 DESC'],
      ['reportes_danos', 'SELECT ciudad, COUNT(*)::int n FROM reportes_danos GROUP BY 1 ORDER BY 2 DESC'],
      ['centros_acopio', 'SELECT ciudad, COUNT(*)::int n FROM centros_acopio GROUP BY 1 ORDER BY 2 DESC'],
      ['puntos_apoyo', 'SELECT ciudad, COUNT(*)::int n FROM puntos_apoyo GROUP BY 1 ORDER BY 2 DESC'],
      ['mascotas_perdidas', 'SELECT ciudad, COUNT(*)::int n FROM mascotas_perdidas GROUP BY 1 ORDER BY 2 DESC'],
    ];
    for (const [tabla, sql] of consultas) {
      const { rows } = await client.query(sql);
      console.log(`\n${tabla}:`);
      if (!rows.length) console.log('  (vacío)');
      for (const r of rows) console.log(`  ${r.ciudad.padEnd(12)} ${r.n}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
