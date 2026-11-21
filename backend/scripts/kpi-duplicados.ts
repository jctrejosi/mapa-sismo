/**
 * kpi-duplicados.ts — Mide la detección de duplicados sobre un conjunto
 * SINTÉTICO etiquetado (declarado como tal; no son datos reales).
 *
 *   npx tsx scripts/kpi-duplicados.ts            (semilla 2026, 300 eventos)
 *   npx tsx scripts/kpi-duplicados.ts 7 500      (otra semilla y tamaño)
 *   npx tsx scripts/kpi-duplicados.ts 2026 300 0.5  (la mitad de los reportes sin dirección)
 *
 * Cómo se arma el conjunto (semilla fija, reproducible):
 *  - Cada "evento" es una situación real distinta (una familia sin agua, una
 *    casa con grietas…), en un punto de un barrio de Manizales, con su dirección
 *    y detalles. Cada reporte marca su punto en el mapa cerca del evento (así
 *    funciona el formulario: cada reporte crea su sector con esas coordenadas).
 *  - Cada evento genera 1 reporte original y 0 a 3 duplicados, que pueden venir
 *    de la misma persona (mismo teléfono) o de vecinos (otro teléfono), con
 *    otra redacción, errores de tipeo, sin tildes, mayúsculas o texto extra.
 *  - Casos difíciles a propósito: eventos distintos del mismo tipo en el mismo
 *    sector (dos familias sin agua en el mismo barrio) que NO son duplicados.
 *  - Todo ocurre en una ventana de 5 días; se evalúa como en producción: cada
 *    reporte contra los de las 72 h anteriores.
 *
 * Métricas (sobre los reportes que llegan después del primero de su evento):
 *  - Exhaustividad (recall): duplicados reales detectados y enlazados a su evento.
 *  - Precisión: de los marcados como duplicado, cuántos lo eran (y del evento correcto).
 *  - Tiempo por reporte frente a hasta 500 candidatos.
 */
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { mejorDuplicado, type ReporteComparable } from '../src/duplicados/puntaje';

const SEMILLA = Number(process.argv[2] ?? 2026);
const N_EVENTOS = Number(process.argv[3] ?? 300);
// Fracción de reportes que NO dicen la dirección (en la vida real muchos no la dan).
const SIN_DIRECCION = Number(process.argv[4] ?? 0);
const VENTANA_MS = 72 * 3600_000;
const UMBRALES = [0.5, 0.55, 0.6, 0.65, 0.7];

// PRNG determinista (mulberry32)
let s = SEMILLA >>> 0;
const rnd = () => {
  s = (s + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const elegir = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)];
const entre = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

// 25 barrios alrededor de Manizales. En la app, cada "NECESITO AYUDA" crea su propio
// sector con las coordenadas del marcador: la ubicación de cada reporte es un punto.
const BARRIOS = Array.from({ length: 25 }, () => ({ lat: 5.05 + rnd() * 0.04, lng: -75.53 + rnd() * 0.05 }));
const M_GRADO = 111_320; // metros por grado (aprox. en el ecuador)
/** Desplaza un punto `m` metros en una dirección aleatoria. */
const mover = (p: { lat: number; lng: number }, m: number) => {
  const a = rnd() * 2 * Math.PI;
  return { lat: p.lat + (Math.sin(a) * m) / M_GRADO, lng: p.lng + (Math.cos(a) * m) / M_GRADO };
};
const CALLES = ['Calle 48', 'Calle 50', 'Carrera 23', 'Carrera 21', 'Calle 65', 'Avenida Santander', 'Calle 19', 'Carrera 9', 'Calle 27', 'Barrio La Enea', 'Barrio Chipre', 'Villamaría'];

/**
 * Plantillas por tipo: cada situación tiene varias redacciones del MISMO hecho
 * (así reportan distintas personas). {n}=personas, {dir}=dirección, {d}=días.
 */
const PLANTILLAS: Record<string, string[][]> = {
  'Comida y agua': [
    ['Se nos acabó el agua potable, somos {n} personas en {dir}', 'No tenemos agua potable hace {d} días, somos {n} en {dir}', 'Necesitamos agua para tomar, {n} personas en {dir}'],
    ['Necesitamos mercado, hay {n} niños sin comer en {dir}', 'No hay comida en la casa, somos {n} con niños, {dir}', 'Familia de {n} sin alimentos en {dir}, hay niños pequeños'],
  ],
  'Servicios médicos': [
    ['Señora mayor necesita insulina urgente en {dir}', 'Mi mamá es diabética y se le acabó la insulina, {dir}', 'Adulta mayor sin insulina hace {d} días en {dir}'],
    ['Hay un herido con la pierna fracturada en {dir}', 'Persona herida, posible fractura de pierna, {dir}', 'Necesitamos ambulancia, un señor con la pierna rota en {dir}'],
  ],
  'Refugio y abrigo': [
    ['La casa se agrietó y no podemos dormir adentro, somos {n}, {dir}', 'Necesitamos carpas, la vivienda quedó inhabitable en {dir}', 'Familia de {n} sin dónde dormir, la casa tiene grietas, {dir}'],
    ['Necesitamos cobijas, hace mucho frío y hay {n} niños en {dir}', 'Faltan cobijas y ropa abrigada para {n} personas en {dir}', 'Pasamos la noche al aire libre, {n} personas sin cobijas, {dir}'],
  ],
  Escombros: [
    ['Se cayó un muro y los escombros tapan la entrada en {dir}', 'Escombros de un muro bloquean la puerta de la casa, {dir}', 'No podemos salir, un muro caído tapó la entrada en {dir}'],
    ['La vía está bloqueada por escombros en {dir}', 'Derrumbe de escombros cierra la calle en {dir}', 'Calle tapada por escombros, no pasan carros, {dir}'],
  ],
  'Maquinaria y rescate': [
    ['Hay personas atrapadas bajo los escombros en {dir}', 'Se escuchan voces debajo de una casa caída en {dir}', 'Necesitamos rescatistas, hay gente atrapada en {dir}'],
  ],
  Mascotas: [
    ['Se perdió mi perro durante el temblor cerca de {dir}', 'Perro perdido después del sismo, zona {dir}', 'Buscamos a nuestro perro, salió corriendo en el temblor, {dir}'],
  ],
};
const TIPOS = Object.keys(PLANTILLAS);
const EXTRAS = ['', '', '', ' urgente!!', ' por favor ayuda', ' gracias', '. Llamar al número registrado'];

function ruido(t: string): string {
  let x = t;
  if (rnd() < 0.4) x = x.normalize('NFD').replace(/[̀-ͯ]/g, ''); // sin tildes
  if (rnd() < 0.15) x = x.toUpperCase();
  if (rnd() < 0.3) x = x.toLowerCase();
  const errores = rnd() < 0.5 ? entre(1, 3) : 0; // errores de tipeo
  for (let i = 0; i < errores && x.length > 10; i++) {
    const p = entre(1, x.length - 2);
    x = rnd() < 0.5 ? x.slice(0, p) + x.slice(p + 1) : x.slice(0, p) + x[p + 1] + x[p] + x.slice(p + 2);
  }
  return x + elegir(EXTRAS);
}

const relleno = (t: string, v: { n: number; dir: string; d: number }) =>
  t.replace('{n}', String(v.n)).replace('{dir}', rnd() < SIN_DIRECCION ? 'el barrio' : v.dir).replace('{d}', String(v.d));
const telefono = () => `3${entre(0, 2)}${entre(0, 9)}${String(entre(0, 9999999)).padStart(7, '0')}`;

type Reporte = ReporteComparable & { evento: number; ts: number };

// ── Generar ─────────────────────────────────────────────────────────────────
const reportes: Reporte[] = [];
const INICIO = Date.UTC(2026, 10, 10);
let id = 1;
for (let e = 0; e < N_EVENTOS; e++) {
  const tipo = elegir(TIPOS);
  const situacion = entre(0, PLANTILLAS[tipo].length - 1);
  const redacciones = PLANTILLAS[tipo][situacion];
  // Barrios concentrados: muchos eventos distintos caen en el mismo barrio, a pocos
  // cientos de metros entre sí (casos difíciles).
  const lugar = mover(BARRIOS[Math.floor(rnd() ** 2 * BARRIOS.length)], rnd() * 400);
  const v = { n: entre(2, 9), dir: `${elegir(CALLES)} # ${entre(1, 99)}-${entre(1, 99)}`, d: entre(1, 4) };
  const telOriginal = telefono();
  const t0 = INICIO + rnd() * 5 * 24 * 3600_000;
  const copias = elegir([0, 0, 1, 1, 1, 2, 2, 3]);
  for (let c = 0; c <= copias; c++) {
    const mismaPersona = c > 0 && rnd() < 0.4;
    // Cada quien marca el punto a mano: casi siempre a <60 m, a veces hasta 150 m.
    const punto = mover(lugar, rnd() < 0.85 ? rnd() * 60 : 60 + rnd() * 90);
    reportes.push({
      id: id++,
      evento: e,
      tipo,
      texto: c === 0 ? relleno(redacciones[0], v) : ruido(relleno(elegir(redacciones), v)),
      telefono: c === 0 || mismaPersona ? telOriginal : rnd() < 0.85 ? telefono() : null,
      sectorId: null, // cada reporte trae su propio sector/punto
      lat: punto.lat,
      lng: punto.lng,
      ts: t0 + c * rnd() * 36 * 3600_000, // duplicados en las 36 h siguientes
    });
  }
}
reportes.sort((a, b) => a.ts - b.ts);

// ── Evaluar ─────────────────────────────────────────────────────────────────
type Fila = { umbral: number; vp: number; fp: number; fn: number; vn: number; mal_enlazado: number; precision: number; recall: number; f1: number };
const evaluar = (umbral: number): Fila => {
  let vp = 0, fp = 0, fn = 0, vn = 0, malEnlazado = 0;
  const vistos = new Set<number>();
  for (let i = 0; i < reportes.length; i++) {
    const r = reportes[i];
    const candidatos = [];
    for (let j = i - 1; j >= 0 && r.ts - reportes[j].ts <= VENTANA_MS; j--) candidatos.push(reportes[j]);
    const esDuplicado = vistos.has(r.evento);
    vistos.add(r.evento);
    const pred = mejorDuplicado(r, candidatos.slice(0, 500), umbral);
    const predEvento = pred ? reportes.find((x) => x.id === pred.id)!.evento : null;
    if (esDuplicado && predEvento === r.evento) vp++;
    else if (esDuplicado && pred) { malEnlazado++; fp++; fn++; } // marcado, pero contra otro evento
    else if (esDuplicado) fn++;
    else if (pred) fp++;
    else vn++;
  }
  const precision = vp / (vp + fp || 1);
  const recall = vp / (vp + fn || 1);
  return { umbral, vp, fp, fn, vn, mal_enlazado: malEnlazado, precision, recall, f1: (2 * precision * recall) / (precision + recall || 1) };
};

const filas = UMBRALES.map(evaluar);
const duplicadosReales = reportes.length - N_EVENTOS;

// Tiempo: un reporte contra 500 candidatos
const muestra = reportes.slice(0, 500);
const t0 = performance.now();
for (let k = 0; k < 200; k++) mejorDuplicado(reportes[reportes.length - 1 - (k % 50)], muestra, 0.6);
const msPorReporte = (performance.now() - t0) / 200;

// ── Reporte ─────────────────────────────────────────────────────────────────
const pct = (x: number) => `${(x * 100).toFixed(1)} %`;
const tabla = [
  '| Umbral | Precisión | Exhaustividad | F1 | VP | FP | FN | Enlazado a otro evento |',
  '|---|---|---|---|---|---|---|---|',
  ...filas.map((f) => `| ${f.umbral} | ${pct(f.precision)} | ${pct(f.recall)} | ${pct(f.f1)} | ${f.vp} | ${f.fp} | ${f.fn} | ${f.mal_enlazado} |`),
].join('\n');
const md = `# KPI — Detección de duplicados

> **Conjunto SINTÉTICO** generado por \`scripts/kpi-duplicados.ts\` (semilla ${SEMILLA}, ${Math.round(SIN_DIRECCION * 100)} % de reportes sin dirección). No son datos reales.

- Eventos distintos: **${N_EVENTOS}** · Reportes: **${reportes.length}** · Duplicados reales: **${duplicadosReales}**
- Ventana: 72 h · Cada reporte se compara con los anteriores, como en producción.
- Tiempo por reporte (contra 500 candidatos): **${msPorReporte.toFixed(2)} ms**

${tabla}

Umbral en producción: \`DUPLICADOS_UMBRAL=0.6\`.
Exhaustividad = duplicados detectados y enlazados al evento correcto / duplicados reales.
Precisión = marcados correctamente / todos los marcados.
`;
console.log(md);
writeFileSync(path.join(__dirname, 'kpi-duplicados.resultado.md'), md);
