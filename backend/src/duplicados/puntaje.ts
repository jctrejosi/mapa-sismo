/**
 * Detección de posibles duplicados entre reportes ciudadanos.
 *
 * Funciones puras (sin BD) para poder probarlas solas. Cada coincidencia suma
 * puntos y queda como una "señal" explicada, para que el operador vea por qué
 * se marcó. Nunca se fusiona ni se borra nada solo: decide el operador.
 */

export type ReporteComparable = {
  id: number;
  tipo: string;
  texto: string;
  telefono: string | null;
  sectorId?: number | null;
  lat: number | null;
  lng: number | null;
};

export type Senal = { nombre: string; detalle: string; peso: number };

export const PESOS = {
  mismoTelefono: 0.35,
  mismoTipo: 0.2,
  mismaZona: 0.25, // mismo sector o a menos de 150 m
  cerca: 0.15, // a menos de 400 m
  texto: 0.3, // se multiplica por la similitud del texto (0 a 1)
  mismosDatos: 0.2, // comparten los números (dirección, cuántas personas…)
  datosDistintos: -0.3, // los dos traen números y ninguno coincide: casi seguro son casos distintos
};
export const UMBRAL_TEXTO = 0.3;

/** Minúsculas, sin tildes ni signos, espacios simples. */
export function normalizar(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function trigramas(s: string): Set<string> {
  const t = ` ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

/** Similitud de Jaccard sobre trigramas de caracteres (0 a 1). Tolera errores de tipeo. */
export function similitudTexto(a: unknown, b: unknown): number {
  const na = normalizar(a);
  const nb = normalizar(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = trigramas(na);
  const tb = trigramas(nb);
  let comunes = 0;
  for (const g of ta) if (tb.has(g)) comunes++;
  return comunes / (ta.size + tb.size - comunes);
}

/**
 * Números del texto (dirección, cantidades): lo que más distingue un caso de otro
 * del mismo barrio. Incluye pares consecutivos porque una dirección es una secuencia:
 * "Calle 48 # 52-10" y "Calle 48 # 10-85" comparten 48 y 10, pero no los pares.
 */
export function numeros(s: unknown): Set<string> {
  const n = normalizar(s).match(/\d+/g) ?? [];
  return new Set([...n, ...n.slice(1).map((x, i) => `${n[i]}-${x}`)]);
}

/** Distancia en metros entre dos puntos (Haversine). */
export function distanciaM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function soloDigitos(t: string | null): string {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length === 12 && d.startsWith('57') ? d.slice(2) : d;
}

/** Puntaje (0 a 1) de que `b` sea el mismo reporte que `a`, con sus señales. */
export function puntajeDuplicado(a: ReporteComparable, b: ReporteComparable): { puntaje: number; senales: Senal[] } {
  const senales: Senal[] = [];

  const ta = soloDigitos(a.telefono);
  if (ta.length >= 7 && ta === soloDigitos(b.telefono)) {
    senales.push({ nombre: 'mismo_telefono', detalle: 'Reportado desde el mismo teléfono', peso: PESOS.mismoTelefono });
  }

  if (normalizar(a.tipo) && normalizar(a.tipo) === normalizar(b.tipo)) {
    senales.push({ nombre: 'mismo_tipo', detalle: `Mismo tipo: ${b.tipo}`, peso: PESOS.mismoTipo });
  }

  const mismoSector = a.sectorId != null && a.sectorId === b.sectorId;
  const d =
    a.lat != null && a.lng != null && b.lat != null && b.lng != null
      ? distanciaM(a.lat, a.lng, b.lat, b.lng)
      : null;
  if (mismoSector || (d != null && d <= 150)) {
    senales.push({
      nombre: 'misma_zona',
      detalle: mismoSector ? 'Mismo sector' : `A ${Math.round(d!)} m`,
      peso: PESOS.mismaZona,
    });
  } else if (d != null && d <= 400) {
    senales.push({ nombre: 'cerca', detalle: `A ${Math.round(d)} m`, peso: PESOS.cerca });
  }

  const sim = similitudTexto(a.texto, b.texto);
  if (sim >= UMBRAL_TEXTO) {
    senales.push({
      nombre: 'texto_similar',
      detalle: `Descripción ${Math.round(sim * 100)} % similar`,
      peso: Math.round(PESOS.texto * sim * 100) / 100,
    });
  }

  const na = numeros(a.texto);
  const nb = numeros(b.texto);
  if (na.size && nb.size) {
    const comunes = [...na].filter((x) => nb.has(x)).length;
    const j = comunes / (na.size + nb.size - comunes);
    // Contra el que trae MENOS datos: si uno no dio la dirección, eso no es contradicción.
    const contenidos = comunes / Math.min(na.size, nb.size);
    if (j >= 0.5) {
      senales.push({ nombre: 'mismos_datos', detalle: 'Coinciden dirección o cantidades', peso: PESOS.mismosDatos });
    } else if (contenidos < 0.6) {
      senales.push({ nombre: 'datos_distintos', detalle: 'Dirección o cantidades distintas', peso: PESOS.datosDistintos });
    }
  }

  const puntaje = Math.max(0, Math.min(1, Math.round(senales.reduce((s, x) => s + x.peso, 0) * 100) / 100));
  return { puntaje, senales };
}

/** El candidato más parecido que supere el umbral, o null. */
export function mejorDuplicado(
  nuevo: ReporteComparable,
  candidatos: ReporteComparable[],
  umbral: number,
): { id: number; puntaje: number; senales: Senal[] } | null {
  let mejor: { id: number; puntaje: number; senales: Senal[] } | null = null;
  for (const c of candidatos) {
    if (c.id === nuevo.id) continue;
    const r = puntajeDuplicado(nuevo, c);
    if (r.puntaje >= umbral && (!mejor || r.puntaje > mejor.puntaje)) mejor = { id: c.id, ...r };
  }
  return mejor;
}
