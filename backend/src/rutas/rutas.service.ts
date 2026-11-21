import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';

/**
 * Orden "del más cercano al más lejano" por distancia REAL por calles, usando
 * OSRM auto-hospedado (ver docs/rutas-osrm.md).
 *
 * PRIVACIDAD (Ley 1581): la posición del usuario es dato personal. No se guarda,
 * no se registra en logs ni en mensajes de error y no viaja en la URL de este
 * backend (por eso el endpoint es POST). Al llamar a OSRM las coordenadas van en
 * la URL interna (red del servidor), lo cual es aceptable; esa URL no se registra.
 */

export const MAX_DESTINOS = 25;
export const OSRM_TIMEOUT_MS = 3000;
// Colombia aproximada.
const LAT_MIN = -5;
const LAT_MAX = 14;
const LNG_MIN = -82;
const LNG_MAX = -66;

export interface Punto {
  lat: number;
  lng: number;
}
export interface Destino extends Punto {
  id: string | number;
}
export interface ResultadoCercano {
  id: string | number;
  metros: number | null;
  segundos: number | null;
}
export interface RespuestaCercanos {
  proveedor: 'osrm';
  resultados: ResultadoCercano[];
}

const noDisponible = () =>
  new HttpException({ message: 'Servicio de rutas no disponible' }, HttpStatus.SERVICE_UNAVAILABLE);

function esPunto(p: unknown): p is Punto {
  if (typeof p !== 'object' || p === null) return false;
  const { lat, lng } = p as Record<string, unknown>;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= LAT_MIN &&
    lat <= LAT_MAX &&
    lng >= LNG_MIN &&
    lng <= LNG_MAX
  );
}

/** Valida el cuerpo. Los mensajes nunca incluyen valores recibidos. */
export function validarCuerpo(body: unknown): { origen: Punto; destinos: Destino[] } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!esPunto(b.origen)) throw new BadRequestException('origen inválido (lat/lng numéricos dentro de Colombia)');
  const ds = b.destinos;
  if (!Array.isArray(ds) || ds.length < 1) throw new BadRequestException('destinos debe tener al menos 1 elemento');
  if (ds.length > MAX_DESTINOS) throw new BadRequestException(`destinos admite máximo ${MAX_DESTINOS}`);
  const vistos = new Set<string>();
  for (const d of ds) {
    const id = (d as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) {
      throw new BadRequestException('cada destino necesita un id (texto o número)');
    }
    if (!esPunto(d)) throw new BadRequestException('destino con coordenadas inválidas');
    const clave = `${typeof id}:${id}`;
    if (vistos.has(clave)) throw new BadRequestException('ids de destinos repetidos');
    vistos.add(clave);
  }
  return { origen: b.origen, destinos: ds as Destino[] };
}

const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

@Injectable()
export class RutasService {
  async cercanos(body: unknown): Promise<RespuestaCercanos> {
    const { origen, destinos } = validarCuerpo(body);
    const base = (process.env.OSRM_URL ?? '').trim().replace(/\/+$/, '');
    if (!base) throw noDisponible();

    const coords = [origen, ...destinos].map((p) => `${p.lng},${p.lat}`).join(';');
    const url = `${base}/table/v1/car/${coords}?sources=0&annotations=duration,distance`;

    let data: { code?: unknown; durations?: unknown; distances?: unknown };
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
      // OSRM responde 400 con code "NoSegment"/"InvalidQuery" para coordenadas sin calle cercana.
      if (res.status >= 500) throw new Error('OSRM HTTP ' + res.status);
      data = (await res.json()) as typeof data;
    } catch {
      // Sin detalle del error: podría incluir la URL (y con ella la posición).
      throw noDisponible();
    }

    if (data.code !== 'Ok') {
      return { proveedor: 'osrm', resultados: destinos.map(({ id }) => ({ id, metros: null, segundos: null })) };
    }
    const dur = (data.durations as unknown[][] | undefined)?.[0];
    const dist = (data.distances as unknown[][] | undefined)?.[0];
    if (!Array.isArray(dur) || !Array.isArray(dist) || dur.length !== destinos.length + 1 || dist.length !== destinos.length + 1) {
      throw noDisponible();
    }
    return {
      proveedor: 'osrm',
      resultados: destinos.map(({ id }, i) => ({
        id,
        metros: numOrNull(dist[i + 1]),
        segundos: numOrNull(dur[i + 1]),
      })),
    };
  }
}
