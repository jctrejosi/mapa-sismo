import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { desc, eq, inArray } from 'drizzle-orm';
import { DB, Db } from '../db/database';
import { estacionesCo2, lecturasCo2 } from '../db/schema';
import { emitAppEvent } from '../events/events.module';
import { asIso, asNum } from '../common/serialize';
import { str, toInt, toNum } from '../common/util';

// ── Matemática oficial de la patente NC2022-0005468 ──────────────────────────

export type NivelCo2 = 'baja' | 'sin_definir' | 'alta';
export type TipoZonaCo2 = 'zona_1' | 'zona_2';
export type OrigenTramaCo2 = 'simulado' | 'hardware';

/**
 * Ecuación (3): frecuencia de barrido f_b (MHz) = 10 * v_m (mV),
 * cubriendo el rango de 1 a 20 MHz de la ionósfera.
 */
export function calcularFbMhz(vmMv: number): number {
  return Number((10 * vmMv).toFixed(4));
}

/**
 * Ecuación (1): f_0 = sqrt(9 * N_e)  =>  N_e = f_0^2 / 9  (electrones / cm³ × escala).
 */
export function calcularNe(f0Mhz: number): number {
  return Number(((f0Mhz * f0Mhz) / 9).toFixed(4));
}

/**
 * Inversa de la Ecuación (1): a partir de N_e despeja f_0 = sqrt(9 * N_e).
 */
export function calcularF0DesdeNe(ne: number): number {
  if (ne <= 0) return 0;
  return Number(Math.sqrt(9 * ne).toFixed(4));
}

/**
 * Ecuación (2): A_ne = [(N_e1 - N_e2) / (N_e1 + N_e2)] × 100 %
 * Se evalúa en magnitud relativa respecto a la Zona 2 de referencia para
 * clasificar en los umbrales de la etapa 614 (<2 %, 2–10 %, >10 %).
 */
export function calcularAsimetriaPct(ne1: number, ne2: number): number {
  const denom = ne1 + ne2;
  if (denom <= 0) return 0;
  return Number(((Math.abs(ne1 - ne2) / denom) * 100).toFixed(2));
}

/**
 * Etapa 614 de la patente:
 * - < 2 %     -> contaminación baja
 * - 2 %–10 %  -> zona aún sin definir
 * - > 10 %    -> contaminación alta (activar alarma)
 */
export function clasificarNivelCo2(anePct: number): NivelCo2 {
  if (anePct > 10) return 'alta';
  if (anePct >= 2) return 'sin_definir';
  return 'baja';
}

// ── Estaciones semilla (Zona 2 referencia + Zona 1 estudio por ciudad) ──────

interface EstacionSeed {
  codigo: string;
  ciudad: string;
  nombre: string;
  barrio: string;
  zona: TipoZonaCo2;
  lat: number;
  lng: number;
  radio_m: number;
  /** Perfil físico para el simulador autónomo de telemetría (Asimetría objetivo %). */
  perfil: {
    baseAnePct: number;
    oscilacionPct: number;
    fase: number;
    f0RefMhz: number;
  };
}

const ESTACIONES_SEED: EstacionSeed[] = [
  // Manizales (red principal alrededor de la UNAL / Eje Cafetero)
  {
    codigo: '100b-MZL-REF',
    ciudad: 'manizales',
    nombre: 'Reserva Forestal Río Blanco (Zona 2 · Referencia)',
    barrio: 'Río Blanco',
    zona: 'zona_2',
    lat: 5.0785,
    lng: -75.4375,
    radio_m: 950,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0, f0RefMhz: 14.6 },
  },
  {
    codigo: '100a-MZL-IND',
    ciudad: 'manizales',
    nombre: 'Zona Industrial Maltería (Dispositivo 100a)',
    barrio: 'Maltería',
    zona: 'zona_1',
    lat: 5.0342,
    lng: -75.4495,
    radio_m: 1250,
    perfil: { baseAnePct: 15.8, oscilacionPct: 2.8, fase: 0.4, f0RefMhz: 14.6 },
  },
  {
    codigo: '100c-MZL-CEN',
    ciudad: 'manizales',
    nombre: 'Centro Histórico / Plaza de Bolívar (Dispositivo 100c)',
    barrio: 'Centro',
    zona: 'zona_1',
    lat: 5.0689,
    lng: -75.5174,
    radio_m: 1050,
    // Oscila alrededor de 11.4 % (±3.2 %) para cruzar naturalmente el umbral del 10 %
    perfil: { baseAnePct: 11.4, oscilacionPct: 3.2, fase: 1.1, f0RefMhz: 14.6 },
  },
  {
    codigo: '100d-MZL-CAB',
    ciudad: 'manizales',
    nombre: 'Sector El Cable / Av. Santander (Dispositivo 100d)',
    barrio: 'El Cable',
    zona: 'zona_1',
    lat: 5.0562,
    lng: -75.4865,
    radio_m: 950,
    perfil: { baseAnePct: 6.1, oscilacionPct: 1.6, fase: 2.1, f0RefMhz: 14.6 },
  },
  {
    codigo: '100e-MZL-YAR',
    ciudad: 'manizales',
    nombre: 'Ecoparque Los Yarumos / La Nubia (Dispositivo 100e)',
    barrio: 'Los Yarumos',
    zona: 'zona_1',
    lat: 5.0395,
    lng: -75.4715,
    radio_m: 900,
    perfil: { baseAnePct: 1.15, oscilacionPct: 0.45, fase: 0.7, f0RefMhz: 14.6 },
  },

  // Pereira
  {
    codigo: '100b-PEI-REF',
    ciudad: 'pereira',
    nombre: 'Santuario Otún Quimbaya (Zona 2 · Referencia)',
    barrio: 'La Florida',
    zona: 'zona_2',
    lat: 4.7365,
    lng: -75.587,
    radio_m: 950,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0.2, f0RefMhz: 14.5 },
  },
  {
    codigo: '100a-PEI-IND',
    ciudad: 'pereira',
    nombre: 'Corredor Dosquebradas / La Popa (Dispositivo 100a)',
    barrio: 'La Popa',
    zona: 'zona_1',
    lat: 4.8285,
    lng: -75.6768,
    radio_m: 1200,
    perfil: { baseAnePct: 13.9, oscilacionPct: 2.3, fase: 1.7, f0RefMhz: 14.5 },
  },
  {
    codigo: '100c-PEI-CEN',
    ciudad: 'pereira',
    nombre: 'Parque Olaya Herrera / Centro (Dispositivo 100c)',
    barrio: 'Centro',
    zona: 'zona_1',
    lat: 4.8133,
    lng: -75.6961,
    radio_m: 950,
    perfil: { baseAnePct: 5.4, oscilacionPct: 1.5, fase: 2.6, f0RefMhz: 14.5 },
  },

  // Armenia
  {
    codigo: '100b-AXM-REF',
    ciudad: 'armenia',
    nombre: 'Bosque Jardín Botánico del Quindío (Zona 2 · Referencia)',
    barrio: 'Calarcá / Sur',
    zona: 'zona_2',
    lat: 4.5045,
    lng: -75.6505,
    radio_m: 900,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0.5, f0RefMhz: 14.4 },
  },
  {
    codigo: '100a-AXM-CEN',
    ciudad: 'armenia',
    nombre: 'Corredor Vial Terminal / Centro (Dispositivo 100a)',
    barrio: 'Centro',
    zona: 'zona_1',
    lat: 4.5339,
    lng: -75.6811,
    radio_m: 1050,
    perfil: { baseAnePct: 7.4, oscilacionPct: 2.2, fase: 1.3, f0RefMhz: 14.4 },
  },

  // Cali
  {
    codigo: '100b-CLO-REF',
    ciudad: 'cali',
    nombre: 'Ecoparque Cerro de las Tres Cruces (Zona 2 · Referencia)',
    barrio: 'Normandía',
    zona: 'zona_2',
    lat: 3.4675,
    lng: -76.555,
    radio_m: 1000,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0.3, f0RefMhz: 14.8 },
  },
  {
    codigo: '100a-CLO-ACO',
    ciudad: 'cali',
    nombre: 'Zona Industrial Acopi / Yumbo Sur (Dispositivo 100a)',
    barrio: 'Acopi',
    zona: 'zona_1',
    lat: 3.4955,
    lng: -76.5085,
    radio_m: 1350,
    perfil: { baseAnePct: 16.4, oscilacionPct: 2.7, fase: 0.9, f0RefMhz: 14.8 },
  },

  // Riosucio
  {
    codigo: '100b-RIO-REF',
    ciudad: 'riosucio',
    nombre: 'Reserva Cerro Ingrumá (Zona 2 · Referencia)',
    barrio: 'Ingrumá',
    zona: 'zona_2',
    lat: 5.4242,
    lng: -75.7105,
    radio_m: 850,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0.6, f0RefMhz: 14.3 },
  },
  {
    codigo: '100a-RIO-CEN',
    ciudad: 'riosucio',
    nombre: 'Casco Urbano Riosucio (Dispositivo 100a)',
    barrio: 'Centro',
    zona: 'zona_1',
    lat: 5.4167,
    lng: -75.7,
    radio_m: 900,
    perfil: { baseAnePct: 1.4, oscilacionPct: 0.5, fase: 1.9, f0RefMhz: 14.3 },
  },

  // Quibdó
  {
    codigo: '100b-UIB-REF',
    ciudad: 'quibdo',
    nombre: 'Selva Protectora Atrato Norte (Zona 2 · Referencia)',
    barrio: 'Margen Occidental',
    zona: 'zona_2',
    lat: 5.712,
    lng: -76.678,
    radio_m: 950,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0.8, f0RefMhz: 14.7 },
  },
  {
    codigo: '100a-UIB-CEN',
    ciudad: 'quibdo',
    nombre: 'Centro / Malecón de Quibdó (Dispositivo 100a)',
    barrio: 'Centro',
    zona: 'zona_1',
    lat: 5.6942,
    lng: -76.6583,
    radio_m: 950,
    perfil: { baseAnePct: 3.1, oscilacionPct: 1.1, fase: 2.3, f0RefMhz: 14.7 },
  },

  // Norte del Valle
  {
    codigo: '100b-NVL-REF',
    ciudad: 'norte_valle',
    nombre: 'Reserva Bosque Seco El Vínculo (Zona 2 · Referencia)',
    barrio: 'Zona Rural',
    zona: 'zona_2',
    lat: 3.8845,
    lng: -76.265,
    radio_m: 950,
    perfil: { baseAnePct: 0, oscilacionPct: 0, fase: 0.1, f0RefMhz: 14.5 },
  },
  {
    codigo: '100a-NVL-BUG',
    ciudad: 'norte_valle',
    nombre: 'Corredor Vial Buga – Tuluá (Dispositivo 100a)',
    barrio: 'Corredor Industrial',
    zona: 'zona_1',
    lat: 3.9,
    lng: -76.0,
    radio_m: 1150,
    perfil: { baseAnePct: 8.8, oscilacionPct: 2.6, fase: 1.5, f0RefMhz: 14.5 },
  },
];

const CIUDADES_VALIDAS = new Set(ESTACIONES_SEED.map((s) => s.ciudad));

const CIUDAD_CENTERS: Record<string, [number, number]> = {
  manizales: [5.0703, -75.5138],
  riosucio: [5.4167, -75.7],
  pereira: [4.8133, -75.6961],
  cali: [3.4516, -76.532],
  quibdo: [5.6942, -76.6583],
  norte_valle: [3.9, -76.0],
  armenia: [4.5339, -75.6811],
};

function normalizarCiudad(v: unknown): string | null {
  const c = str(v).toLowerCase();
  if (!c || c === 'all' || c === 'todas' || c === 'colombia') return null;
  if (c === 'quibdó') return 'quibdo';
  if (c === 'norte del valle') return 'norte_valle';
  return CIUDADES_VALIDAS.has(c) ? c : 'manizales';
}

function inferirCiudadDesdeCodigo(codigo: string): string {
  const upper = codigo.toUpperCase();
  if (upper.includes('-PEI-')) return 'pereira';
  if (upper.includes('-CLO-')) return 'cali';
  if (upper.includes('-AXM-')) return 'armenia';
  if (upper.includes('-RIO-')) return 'riosucio';
  if (upper.includes('-UIB-')) return 'quibdo';
  if (upper.includes('-NVL-')) return 'norte_valle';
  return 'manizales';
}

function normalizarTipoZona(v: unknown, codigo = ''): TipoZonaCo2 {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === '2' || s === 'zona_2' || s === 'zona2' || s === 'referencia' || s === 'ref') {
    return 'zona_2';
  }
  if (s === '1' || s === 'zona_1' || s === 'zona1' || s === 'estudio') {
    return 'zona_1';
  }
  const upper = codigo.toUpperCase();
  if (upper.startsWith('100B') || upper.includes('-REF')) return 'zona_2';
  return 'zona_1';
}

export interface LecturaCo2Dto {
  id: number;
  estacion_id: number;
  referencia_id: number | null;
  vm_mv: number;
  f_mod_hz: number;
  f0_mhz: number;
  muestras_ne: number[];
  ne_zona: number;
  ne_referencia: number;
  asimetria_pct: number;
  nivel: NivelCo2;
  alerta_activa: boolean;
  origen: OrigenTramaCo2;
  created_at: string;
}

export interface ZonaCo2Dto {
  id: number;
  codigo: string;
  ciudad: string;
  nombre: string;
  barrio: string;
  zona: TipoZonaCo2;
  lat: number;
  lng: number;
  radio_m: number;
  activa: boolean;
  referencia_nombre?: string;
  ultima_lectura: LecturaCo2Dto | null;
}

export interface TramaNormalizada {
  codigo: string;
  estacion_id: number;
  vm_mv: number | null;
  f_mod_hz: number | null;
  f0_mhz: number | null;
  muestras_f0_mhz: number[];
  muestras_ne: number[];
  ne_zona: number | null;
  ne_referencia: number | null;
  origen?: OrigenTramaCo2;
  // Metadatos opcionales para auto-registro de hardware nuevo
  nombre?: string;
  ciudad?: string;
  barrio?: string;
  zona?: TipoZonaCo2;
  lat?: number | null;
  lng?: number | null;
  radio_m?: number | null;
}

function parseNumArray(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => toNum(v)).filter((v): v is number => v !== null && v > 0);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[;|,\s]+/)
      .map((v) => toNum(v))
      .filter((v): v is number => v !== null && v > 0);
  }
  return [];
}

/**
 * Normaliza cualquier formato de trama IoT proveniente de los equipos de la patente:
 * 1) JSON estándar (`codigo`, `f0_mhz`, `muestras_f0_mhz`, `vm_mv`, `f_mod_hz`)
 * 2) Aliases de firmware (`device_id`, `nodo`, `fc`, `f0`, `samples`, `ne1`, `ne2`, etc.)
 * 3) Trama en texto plano clave-valor (`"ID=100x-MZL,F0=11.9,LAT=5.06,LNG=-75.50"`)
 * 4) Trama en texto plano CSV (`"100z-MZL-UNAL;12.40;12.45;12.42;360"`)
 */
export function normalizarTramaInput(rawBody: unknown): TramaNormalizada {
  let obj: Record<string, unknown> = {};

  const rawString =
    typeof rawBody === 'string'
      ? rawBody.trim()
      : rawBody && typeof rawBody === 'object'
        ? str(
            (rawBody as Record<string, unknown>).trama ??
              (rawBody as Record<string, unknown>).raw ??
              (rawBody as Record<string, unknown>).payload,
          )
        : '';

  if (rawString) {
    if (rawString.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawString);
        if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
      } catch {
        /* se intenta abajo como clave-valor / CSV */
      }
    }

    if (Object.keys(obj).length === 0) {
      if (rawString.includes('=')) {
        // Pares CLAVE=VALOR separados por coma, punto y coma o salto de línea antes de la siguiente CLAVE=
        const tokens = rawString
          .split(/\s*(?:,|;|\r?\n)\s*(?=[A-Za-z_][A-Za-z0-9_]*\s*=)/)
          .map((t) => t.trim())
          .filter(Boolean);
        for (const token of tokens) {
          const eqIdx = token.indexOf('=');
          if (eqIdx <= 0) continue;
          const k = token.slice(0, eqIdx).trim().toUpperCase();
          const v = token.slice(eqIdx + 1).trim();
          if (['ID', 'CODIGO', 'DEVICE_ID', 'NODE', 'NODO', 'SENSOR'].includes(k)) obj.codigo = v;
          else if (['ESTACION_ID', 'STATION_ID'].includes(k)) obj.estacion_id = v;
          else if (['F0', 'FC', 'F0_MHZ', 'FREQ', 'FRECUENCIA'].includes(k)) {
            if (v.includes(';') || v.includes('|')) obj.muestras_f0_mhz = v;
            else obj.f0_mhz = v;
          } else if (['MUESTRAS_F0', 'SAMPLES', 'SAMPLES_F0', 'F0_SAMPLES'].includes(k)) {
            obj.muestras_f0_mhz = v;
          } else if (['MUESTRAS_NE', 'NE_SAMPLES', 'SAMPLES_NE'].includes(k)) {
            obj.muestras_ne = v;
          } else if (['NE', 'NE1', 'NE_ZONA', 'DENSIDAD'].includes(k)) obj.ne_zona = v;
          else if (['NE2', 'NE_REF', 'NE_REFERENCIA'].includes(k)) obj.ne_referencia = v;
          else if (['VM', 'VM_MV', 'VOLT', 'VOLT_MV'].includes(k)) obj.vm_mv = v;
          else if (['FM', 'F_MOD', 'F_MOD_HZ', 'MOD_HZ'].includes(k)) obj.f_mod_hz = v;
          else if (['LAT', 'LATITUDE', 'LATITUD'].includes(k)) obj.lat = v;
          else if (['LNG', 'LON', 'LONGITUDE', 'LONGITUD'].includes(k)) obj.lng = v;
          else if (['CIUDAD', 'CITY'].includes(k)) obj.ciudad = v;
          else if (['NOMBRE', 'NAME'].includes(k)) obj.nombre = v;
          else if (['BARRIO'].includes(k)) obj.barrio = v;
          else if (['ZONA', 'ZONE'].includes(k)) obj.zona = v;
          else if (['RADIO', 'RADIO_M', 'RADIUS_M'].includes(k)) obj.radio_m = v;
          else if (['ORIGEN', 'ORIGIN'].includes(k)) obj.origen = v;
        }
      } else {
        // Formato CSV posicional:
        // - 5+ cols: codigo;f0_1;f0_2;f0_3;f_mod_hz
        // - 2..4 cols: codigo;f0_mhz;vm_mv?;f_mod_hz?
        const sep = rawString.includes(';') ? ';' : ',';
        const cols = rawString.split(sep).map((c) => c.trim());
        if (cols[0]) obj.codigo = cols[0];
        if (cols.length >= 5) {
          obj.muestras_f0_mhz = [cols[1], cols[2], cols[3]];
          if (cols[4]) obj.f_mod_hz = cols[4];
        } else {
          if (cols[1]) obj.f0_mhz = cols[1];
          if (cols[2]) obj.vm_mv = cols[2];
          if (cols[3]) obj.f_mod_hz = cols[3];
        }
      }
    }
  } else if (rawBody && typeof rawBody === 'object') {
    obj = rawBody as Record<string, unknown>;
  }

  // Mezclar metadatos adicionales si venían junto a `{ trama: "..." }`
  if (rawBody && typeof rawBody === 'object') {
    const outer = rawBody as Record<string, unknown>;
    obj = { ...outer, ...obj };
  }

  const codigo = str(
    obj.codigo ??
      obj.device_id ??
      obj.deviceId ??
      obj.nodo ??
      obj.node_id ??
      obj.sensor_id ??
      obj.estacion_codigo ??
      obj.id_dispositivo,
  );
  const estacion_id = toInt(obj.estacion_id ?? obj.estacionId ?? obj.station_id, 0);

  const vm_mv = toNum(obj.vm_mv ?? obj.vmMv ?? obj.vm ?? obj.volt_mv ?? obj.voltaje_mv);
  const f_mod_hz = toNum(obj.f_mod_hz ?? obj.fModHz ?? obj.f_mod ?? obj.fm_hz ?? obj.mod_hz);
  const f0_mhz = toNum(
    obj.f0_mhz ?? obj.f0Mhz ?? obj.f0 ?? obj.fc ?? obj.fc_mhz ?? obj.freq_mhz ?? obj.frecuencia_corte,
  );

  const muestras_f0_mhz = parseNumArray(
    obj.muestras_f0_mhz ??
      obj.muestrasF0Mhz ??
      obj.muestras_f0 ??
      obj.f0_samples ??
      obj.samples_f0 ??
      obj.frecuencias ??
      obj.samples,
  ).filter((v) => v <= 30);

  const muestras_ne = parseNumArray(
    obj.muestras_ne ?? obj.muestrasNe ?? obj.ne_samples ?? obj.samples_ne ?? obj.muestras,
  );

  const ne_zona = toNum(obj.ne_zona ?? obj.neZona ?? obj.ne1 ?? obj.ne ?? obj.densidad_electrones);
  const ne_referencia = toNum(obj.ne_referencia ?? obj.neReferencia ?? obj.ne2 ?? obj.ne_ref);

  const rawOrigen = str(obj.origen).toLowerCase();
  const origen: OrigenTramaCo2 | undefined =
    rawOrigen === 'simulado' ? 'simulado' : rawOrigen === 'hardware' ? 'hardware' : undefined;

  const lat = toNum(obj.lat ?? obj.latitude ?? obj.latitud);
  const lng = toNum(obj.lng ?? obj.lon ?? obj.longitude ?? obj.longitud);
  const radioRaw = toInt(obj.radio_m ?? obj.radioM ?? obj.radius_m, 0);
  const ciudadRaw = str(obj.ciudad ?? obj.city);
  const nombreRaw = str(obj.nombre ?? obj.name);
  const barrioRaw = str(obj.barrio);
  const zonaInput = obj.zona ?? obj.zone;

  return {
    codigo,
    estacion_id,
    vm_mv,
    f_mod_hz,
    f0_mhz,
    muestras_f0_mhz,
    muestras_ne,
    ne_zona,
    ne_referencia,
    origen,
    nombre: nombreRaw || undefined,
    ciudad: ciudadRaw ? normalizarCiudad(ciudadRaw) ?? 'manizales' : undefined,
    barrio: barrioRaw || undefined,
    zona: zonaInput !== undefined ? normalizarTipoZona(zonaInput, codigo) : undefined,
    lat,
    lng,
    radio_m: radioRaw > 0 ? radioRaw : null,
  };
}

@Injectable()
class Co2Service implements OnModuleInit, OnModuleDestroy {
  private simTimer: NodeJS.Timeout | null = null;
  private tickCount = 0;
  private lastAlertEmitAt = 0;
  private lastNivelByCodigo = new Map<string, NivelCo2>();
  private lastHardwareAtByCodigo = new Map<string, number>();

  // Respaldo en memoria para asegurar continuidad incluso si PostgreSQL no está levantado.
  private memEstaciones: Array<ZonaCo2Dto & { perfil?: EstacionSeed['perfil'] }> = [];
  private memLecturas = new Map<number, LecturaCo2Dto[]>();
  private memEstacionSeq = ESTACIONES_SEED.length + 1;
  private memLecturaSeq = 1;

  constructor(@Inject(DB) private db: Db) {}

  async onModuleInit() {
    this.initMemoryFallback();
    try {
      await this.seedEstacionesDb();
      await this.runSimulationCycle(true);
    } catch (err) {
      console.warn('⚠ CO₂: usando respaldo en memoria al iniciar:', (err as Error)?.message ?? err);
      this.runMemorySimulationCycle(true);
    }

    if (process.env.CO2_SIM_ENABLED !== 'false') {
      this.simTimer = setInterval(() => {
        this.runSimulationCycle(false).catch((err) => {
          console.warn('⚠ CO₂ ciclo simulación:', (err as Error)?.message ?? err);
          this.runMemorySimulationCycle(false);
        });
      }, 35_000);
      this.simTimer.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  private hardwarePriorityMs(): number {
    const raw = Number(process.env.CO2_HARDWARE_PRIORITY_MS ?? 900_000);
    return Number.isFinite(raw) && raw >= 0 ? raw : 900_000;
  }

  private hasRecentHardware(codigo: string): boolean {
    const ts = this.lastHardwareAtByCodigo.get(codigo);
    if (ts === undefined) return false;
    return Date.now() - ts < this.hardwarePriorityMs();
  }

  private initMemoryFallback() {
    if (this.memEstaciones.length > 0) return;
    this.memEstaciones = ESTACIONES_SEED.map((s, idx) => ({
      id: idx + 1,
      codigo: s.codigo,
      ciudad: s.ciudad,
      nombre: s.nombre,
      barrio: s.barrio,
      zona: s.zona,
      lat: s.lat,
      lng: s.lng,
      radio_m: s.radio_m,
      activa: true,
      ultima_lectura: null,
      perfil: s.perfil,
    }));
  }

  private async seedEstacionesDb() {
    const existing = await this.db.select().from(estacionesCo2);
    const byCodigo = new Set(existing.map((e) => e.codigo));
    const missing = ESTACIONES_SEED.filter((s) => !byCodigo.has(s.codigo));
    if (missing.length > 0) {
      await this.db
        .insert(estacionesCo2)
        .values(
          missing.map((s) => ({
            codigo: s.codigo,
            ciudad: s.ciudad,
            nombre: s.nombre,
            barrio: s.barrio,
            zona: s.zona,
            lat: String(s.lat),
            lng: String(s.lng),
            radioM: s.radio_m,
            activa: true,
          })),
        )
        .onConflictDoNothing();
    }
  }

  private serializeLectura(l: typeof lecturasCo2.$inferSelect): LecturaCo2Dto {
    const muestras = Array.isArray(l.muestrasNe)
      ? l.muestrasNe.map((n) => Number(n)).filter((n) => Number.isFinite(n))
      : [];
    const nivel = (l.nivel === 'alta' || l.nivel === 'sin_definir' ? l.nivel : 'baja') as NivelCo2;
    const origen: OrigenTramaCo2 = l.origen === 'hardware' ? 'hardware' : 'simulado';
    return {
      id: l.id,
      estacion_id: l.estacionId,
      referencia_id: l.referenciaId ?? null,
      vm_mv: asNum(l.vmMv),
      f_mod_hz: asNum(l.fModHz),
      f0_mhz: asNum(l.f0Mhz),
      muestras_ne: muestras,
      ne_zona: asNum(l.neZona),
      ne_referencia: asNum(l.neReferencia),
      asimetria_pct: asNum(l.asimetriaPct),
      nivel,
      alerta_activa: Boolean(l.alertaActiva),
      origen,
      created_at: asIso(l.createdAt),
    };
  }

  async listZonas(ciudadParam?: unknown): Promise<ZonaCo2Dto[]> {
    const ciudadFilter = normalizarCiudad(ciudadParam);
    try {
      const rows = ciudadFilter
        ? await this.db.select().from(estacionesCo2).where(eq(estacionesCo2.ciudad, ciudadFilter))
        : await this.db.select().from(estacionesCo2);

      if (!rows.length) return this.listZonasMemory(ciudadFilter);

      const ids = rows.map((r) => r.id);
      const lecturas = await this.db
        .select()
        .from(lecturasCo2)
        .where(inArray(lecturasCo2.estacionId, ids))
        .orderBy(desc(lecturasCo2.createdAt), desc(lecturasCo2.id));

      const latestByStation = new Map<number, LecturaCo2Dto>();
      for (const l of lecturas) {
        if (!latestByStation.has(l.estacionId)) {
          latestByStation.set(l.estacionId, this.serializeLectura(l));
        }
      }

      const refByCiudad = new Map<string, string>();
      for (const r of rows) {
        if (r.zona === 'zona_2') refByCiudad.set(r.ciudad, r.nombre);
      }

      return rows
        .filter((r) => r.activa)
        .map((r) => ({
          id: r.id,
          codigo: r.codigo,
          ciudad: r.ciudad,
          nombre: r.nombre,
          barrio: r.barrio ?? '',
          zona: (r.zona === 'zona_2' ? 'zona_2' : 'zona_1') as TipoZonaCo2,
          lat: asNum(r.lat),
          lng: asNum(r.lng),
          radio_m: r.radioM,
          activa: r.activa,
          referencia_nombre: r.zona === 'zona_1' ? refByCiudad.get(r.ciudad) : undefined,
          ultima_lectura: latestByStation.get(r.id) ?? null,
        }))
        .sort((a, b) => {
          const aa = a.ultima_lectura?.asimetria_pct ?? -1;
          const ab = b.ultima_lectura?.asimetria_pct ?? -1;
          return ab - aa;
        });
    } catch {
      return this.listZonasMemory(ciudadFilter);
    }
  }

  private listZonasMemory(ciudadFilter: string | null): ZonaCo2Dto[] {
    const filtered = ciudadFilter
      ? this.memEstaciones.filter((e) => e.ciudad === ciudadFilter && e.activa)
      : this.memEstaciones.filter((e) => e.activa);

    const refByCiudad = new Map<string, string>();
    for (const r of this.memEstaciones) {
      if (r.zona === 'zona_2') refByCiudad.set(r.ciudad, r.nombre);
    }

    return filtered
      .map(({ perfil: _p, ...rest }) => ({
        ...rest,
        referencia_nombre: rest.zona === 'zona_1' ? refByCiudad.get(rest.ciudad) : undefined,
      }))
      .sort((a, b) => (b.ultima_lectura?.asimetria_pct ?? -1) - (a.ultima_lectura?.asimetria_pct ?? -1));
  }

  async listLecturas(estacionIdParam: unknown, limitParam: unknown): Promise<LecturaCo2Dto[]> {
    const estacionId = toInt(estacionIdParam, 0);
    if (estacionId <= 0) throw new BadRequestException({ error: 'estacion_id inválido' });
    const limit = Math.min(Math.max(toInt(limitParam, 15), 1), 50);

    try {
      const rows = await this.db
        .select()
        .from(lecturasCo2)
        .where(eq(lecturasCo2.estacionId, estacionId))
        .orderBy(desc(lecturasCo2.createdAt), desc(lecturasCo2.id))
        .limit(limit);
      return rows.map((r) => this.serializeLectura(r));
    } catch {
      return (this.memLecturas.get(estacionId) ?? []).slice(0, limit);
    }
  }

  async getEstadoRed() {
    const zonas = await this.listZonas();
    const hardwareActivos: string[] = [];
    for (const [codigo] of this.lastHardwareAtByCodigo) {
      if (this.hasRecentHardware(codigo)) hardwareActivos.push(codigo);
    }

    return {
      patente: 'NC2022-0005468',
      total_estaciones: zonas.length,
      modo_simulador_activo: process.env.CO2_SIM_ENABLED !== 'false',
      prioridad_hardware_ms: this.hardwarePriorityMs(),
      auth_dispositivo_activa: Boolean(process.env.CO2_DEVICE_KEY),
      hardware_activo_codigos: hardwareActivos,
      estaciones_hardware: zonas.filter((z) => z.ultima_lectura?.origen === 'hardware').length,
      formato_tramas_aceptadas: [
        'JSON estándar (POST /api/co2/tramas): { codigo, muestras_f0_mhz | f0_mhz | vm_mv | ne_zona, f_mod_hz }',
        'JSON aliases firmware: { device_id | nodo, fc | f0 | samples, ne1, ne2, lat, lng }',
        'Texto clave-valor (POST /api/co2/tramas/raw): "ID=100a-MZL,F0=12.5;12.6;12.55,VM=1.25,FM=350"',
        'Texto CSV (POST /api/co2/tramas/raw): "100z-MZL-UNAL;12.40;12.45;12.42;360"',
        'Lote offline (POST /api/co2/tramas/lote): { tramas: [...] }',
      ],
    };
  }

  private buildProvisionData(norm: TramaNormalizada) {
    const ciudad = norm.ciudad ?? inferirCiudadDesdeCodigo(norm.codigo);
    const [defLat, defLng] = CIUDAD_CENTERS[ciudad] ?? CIUDAD_CENTERS.manizales;
    const lat = norm.lat !== null && norm.lat !== undefined ? norm.lat : defLat;
    const lng = norm.lng !== null && norm.lng !== undefined ? norm.lng : defLng;
    const zona = norm.zona ?? normalizarTipoZona(undefined, norm.codigo);
    const nombre = norm.nombre ?? `Dispositivo Patente UNAL (${norm.codigo})`;
    const barrio = norm.barrio ?? 'Nodo IoT autoprovisionado';
    const radio_m = norm.radio_m ?? 1050;
    return { codigo: norm.codigo, ciudad, nombre, barrio, zona, lat, lng, radio_m };
  }

  private async autoProvisionEstacionDb(norm: TramaNormalizada): Promise<typeof estacionesCo2.$inferSelect> {
    const data = this.buildProvisionData(norm);
    await this.db
      .insert(estacionesCo2)
      .values({
        codigo: data.codigo,
        ciudad: data.ciudad,
        nombre: data.nombre,
        barrio: data.barrio,
        zona: data.zona,
        lat: String(data.lat),
        lng: String(data.lng),
        radioM: data.radio_m,
        activa: true,
      })
      .onConflictDoNothing();

    const rows = await this.db
      .select()
      .from(estacionesCo2)
      .where(eq(estacionesCo2.codigo, data.codigo))
      .limit(1);
    if (!rows.length) throw new NotFoundException({ error: 'No se pudo provisionar la estación CO₂' });
    return rows[0];
  }

  private autoProvisionEstacionMemory(norm: TramaNormalizada): ZonaCo2Dto {
    const data = this.buildProvisionData(norm);
    const nueva: ZonaCo2Dto = {
      id: this.memEstacionSeq++,
      codigo: data.codigo,
      ciudad: data.ciudad,
      nombre: data.nombre,
      barrio: data.barrio,
      zona: data.zona,
      lat: data.lat,
      lng: data.lng,
      radio_m: data.radio_m,
      activa: true,
      ultima_lectura: null,
    };
    this.memEstaciones.push(nueva);
    return nueva;
  }

  /**
   * Endpoint oficial de ingesta IoT para tramas de la patente NC2022-0005468.
   * Acepta cualquier formato soportado por `normalizarTramaInput`, auto-registra
   * dispositivos físicos nuevos y da prioridad automática sobre el simulador.
   */
  async registrarTrama(rawBody: unknown, defaultOrigen: OrigenTramaCo2 = 'hardware') {
    const norm = normalizarTramaInput(rawBody);
    const codigo = norm.codigo;
    const estacionId = norm.estacion_id;

    if (!codigo && estacionId <= 0) {
      throw new BadRequestException({ error: 'Se requiere codigo (o device_id) o estacion_id de la estación' });
    }

    const origen: OrigenTramaCo2 = norm.origen ?? defaultOrigen;
    const fModInput = norm.f_mod_hz;
    const fModHz =
      fModInput !== null && fModInput >= 300 && fModInput <= 400 ? Number(fModInput.toFixed(2)) : 350;

    const muestrasF0Raw = norm.muestras_f0_mhz;
    const muestrasNeRaw = norm.muestras_ne;
    const vmInput = norm.vm_mv;
    const f0Input = norm.f0_mhz;
    const neZonaInput = norm.ne_zona;

    let f0Mhz: number;
    let vmMv: number;
    let muestrasNe: number[];

    if (muestrasF0Raw.length > 0) {
      const f0Avg = muestrasF0Raw.reduce((a, b) => a + b, 0) / muestrasF0Raw.length;
      f0Mhz = Number(f0Avg.toFixed(4));
      vmMv = vmInput !== null && vmInput > 0 ? Number(vmInput.toFixed(4)) : Number((f0Mhz / 10).toFixed(4));
      muestrasNe = muestrasF0Raw.slice(0, 3).map((f) => calcularNe(f));
    } else if (f0Input !== null && f0Input > 0 && f0Input <= 30) {
      f0Mhz = Number(f0Input.toFixed(4));
      vmMv = vmInput !== null && vmInput > 0 ? Number(vmInput.toFixed(4)) : Number((f0Mhz / 10).toFixed(4));
      if (muestrasNeRaw.length >= 3) {
        muestrasNe = muestrasNeRaw.slice(0, 3).map((n) => Number(n.toFixed(4)));
      } else if (neZonaInput !== null && neZonaInput > 0) {
        const val = Number(neZonaInput.toFixed(4));
        muestrasNe = [val, val, val];
      } else {
        const val = calcularNe(f0Mhz);
        muestrasNe = [val, val, val];
      }
    } else if (vmInput !== null && vmInput > 0 && vmInput <= 3) {
      vmMv = Number(vmInput.toFixed(4));
      f0Mhz = calcularFbMhz(vmMv);
      if (muestrasNeRaw.length >= 3) {
        muestrasNe = muestrasNeRaw.slice(0, 3).map((n) => Number(n.toFixed(4)));
      } else if (neZonaInput !== null && neZonaInput > 0) {
        const val = Number(neZonaInput.toFixed(4));
        muestrasNe = [val, val, val];
      } else {
        const val = calcularNe(f0Mhz);
        muestrasNe = [val, val, val];
      }
    } else if (muestrasNeRaw.length > 0) {
      muestrasNe = muestrasNeRaw.slice(0, 3).map((n) => Number(n.toFixed(4)));
      const neAvg = muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length;
      f0Mhz = calcularF0DesdeNe(neAvg);
      vmMv = Number((f0Mhz / 10).toFixed(4));
    } else if (neZonaInput !== null && neZonaInput > 0) {
      const val = Number(neZonaInput.toFixed(4));
      muestrasNe = [val, val, val];
      f0Mhz = calcularF0DesdeNe(val);
      vmMv = Number((f0Mhz / 10).toFixed(4));
    } else {
      throw new BadRequestException({
        error: 'Se requiere f0_mhz (1–20 MHz), muestras_f0_mhz, vm_mv (0.1–2.0 mV) o ne_zona/muestras_ne',
      });
    }

    while (muestrasNe.length < 3) {
      muestrasNe.push(muestrasNe[muestrasNe.length - 1] ?? calcularNe(f0Mhz));
    }

    const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length).toFixed(4));

    try {
      const stations = await this.db.select().from(estacionesCo2);
      let station = codigo
        ? stations.find((s) => s.codigo === codigo)
        : stations.find((s) => s.id === estacionId);

      if (!station) {
        if (!codigo) throw new NotFoundException({ error: 'Estación CO₂ no encontrada' });
        station = await this.autoProvisionEstacionDb(norm);
      }

      if (origen === 'hardware') {
        this.lastHardwareAtByCodigo.set(station.codigo, Date.now());
      }

      const refStation =
        station.zona === 'zona_2'
          ? station
          : stations.find((s) => s.ciudad === station.ciudad && s.zona === 'zona_2') ?? null;

      let neReferencia = neZona;
      if (station.zona === 'zona_1') {
        if (norm.ne_referencia !== null && norm.ne_referencia > 0) {
          neReferencia = Number(norm.ne_referencia.toFixed(4));
        } else if (refStation) {
          const refReadings = await this.db
            .select()
            .from(lecturasCo2)
            .where(eq(lecturasCo2.estacionId, refStation.id))
            .orderBy(desc(lecturasCo2.createdAt), desc(lecturasCo2.id))
            .limit(1);
          if (refReadings.length > 0) {
            neReferencia = asNum(refReadings[0].neZona);
          } else {
            const seedRef = ESTACIONES_SEED.find((s) => s.codigo === refStation.codigo);
            neReferencia = calcularNe(seedRef?.perfil.f0RefMhz ?? 14.6);
          }
        } else {
          neReferencia = calcularNe(14.6);
        }
      }

      const asimetriaPct = station.zona === 'zona_2' ? 0 : calcularAsimetriaPct(neZona, neReferencia);
      const nivel = station.zona === 'zona_2' ? 'baja' : clasificarNivelCo2(asimetriaPct);
      const alertaActiva = nivel === 'alta';

      const [inserted] = await this.db
        .insert(lecturasCo2)
        .values({
          estacionId: station.id,
          referenciaId: refStation?.id ?? null,
          vmMv: String(vmMv),
          fModHz: String(fModHz),
          f0Mhz: String(f0Mhz),
          muestrasNe,
          neZona: String(neZona),
          neReferencia: String(neReferencia),
          asimetriaPct: String(asimetriaPct),
          nivel,
          alertaActiva,
          origen,
        })
        .returning();

      const dto = this.serializeLectura(inserted);
      this.maybeEmitCo2Alert(
        {
          id: station.id,
          codigo: station.codigo,
          ciudad: station.ciudad,
          nombre: station.nombre,
          barrio: station.barrio ?? '',
          zona: station.zona as TipoZonaCo2,
          lat: asNum(station.lat),
          lng: asNum(station.lng),
          radio_m: station.radioM,
          activa: station.activa,
          ultima_lectura: dto,
        },
        origen === 'hardware',
      );
      return { estacion_codigo: station.codigo, ciudad: station.ciudad, lectura: dto };
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) throw err;
      return this.registrarTramaMemory({ norm, vmMv, fModHz, f0Mhz, muestrasNe, neZona, origen });
    }
  }

  private registrarTramaMemory(params: {
    norm: TramaNormalizada;
    vmMv: number;
    fModHz: number;
    f0Mhz: number;
    muestrasNe: number[];
    neZona: number;
    origen: OrigenTramaCo2;
  }) {
    const { norm } = params;
    let station = norm.codigo
      ? this.memEstaciones.find((s) => s.codigo === norm.codigo)
      : this.memEstaciones.find((s) => s.id === norm.estacion_id);

    if (!station) {
      if (!norm.codigo) throw new NotFoundException({ error: 'Estación CO₂ no encontrada' });
      station = this.autoProvisionEstacionMemory(norm);
    }

    if (params.origen === 'hardware') {
      this.lastHardwareAtByCodigo.set(station.codigo, Date.now());
    }

    const refStation =
      station.zona === 'zona_2'
        ? station
        : this.memEstaciones.find((s) => s.ciudad === station.ciudad && s.zona === 'zona_2') ?? null;

    const neReferencia =
      station.zona === 'zona_2'
        ? params.neZona
        : norm.ne_referencia !== null && norm.ne_referencia > 0
          ? Number(norm.ne_referencia.toFixed(4))
          : refStation?.ultima_lectura?.ne_zona ?? calcularNe(refStation?.perfil?.f0RefMhz ?? 14.6);

    const asimetriaPct = station.zona === 'zona_2' ? 0 : calcularAsimetriaPct(params.neZona, neReferencia);
    const nivel = station.zona === 'zona_2' ? 'baja' : clasificarNivelCo2(asimetriaPct);

    const dto: LecturaCo2Dto = {
      id: this.memLecturaSeq++,
      estacion_id: station.id,
      referencia_id: refStation?.id ?? null,
      vm_mv: params.vmMv,
      f_mod_hz: params.fModHz,
      f0_mhz: params.f0Mhz,
      muestras_ne: params.muestrasNe,
      ne_zona: params.neZona,
      ne_referencia: neReferencia,
      asimetria_pct: asimetriaPct,
      nivel,
      alerta_activa: nivel === 'alta',
      origen: params.origen,
      created_at: new Date().toISOString(),
    };

    station.ultima_lectura = dto;
    const hist = this.memLecturas.get(station.id) ?? [];
    hist.unshift(dto);
    this.memLecturas.set(station.id, hist.slice(0, 50));

    this.maybeEmitCo2Alert(station, params.origen === 'hardware');
    return { estacion_codigo: station.codigo, ciudad: station.ciudad, lectura: dto };
  }

  async registrarLote(items: unknown[]) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException({ error: 'Se requiere un arreglo no vacío de tramas (máx. 100)' });
    }
    if (items.length > 100) {
      throw new BadRequestException({ error: 'El lote no puede superar 100 tramas por petición' });
    }

    const resultados: Array<{ indice: number; ok: boolean; data?: unknown; error?: string }> = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const data = await this.registrarTrama(items[i], 'hardware');
        resultados.push({ indice: i, ok: true, data });
      } catch (err) {
        resultados.push({
          indice: i,
          ok: false,
          error: (err as Error)?.message ?? 'Trama inválida',
        });
      }
    }

    const procesadas = resultados.filter((r) => r.ok).length;
    return {
      total: items.length,
      procesadas,
      errores: items.length - procesadas,
      resultados,
    };
  }

  private maybeEmitCo2Alert(station: ZonaCo2Dto, forceImmediate: boolean) {
    const lectura = station.ultima_lectura;
    if (!lectura || station.zona !== 'zona_1') return;

    const prevNivel = this.lastNivelByCodigo.get(station.codigo);
    this.lastNivelByCodigo.set(station.codigo, lectura.nivel);

    if (lectura.nivel !== 'alta') return;

    const now = Date.now();
    const enteredAlta = prevNivel !== undefined && prevNivel !== 'alta';
    const cooldownElapsed = now - this.lastAlertEmitAt >= 60_000;

    if (!forceImmediate && !enteredAlta && !cooldownElapsed) return;

    this.lastAlertEmitAt = now;
    emitAppEvent({
      type: 'co2_alerta',
      mensaje: `Alerta CO₂ (${lectura.asimetria_pct.toFixed(1)}% > 10%): ${station.nombre}`,
      ciudad: station.ciudad,
      item: {
        estacion_id: station.id,
        codigo: station.codigo,
        asimetria_pct: lectura.asimetria_pct,
        f0_mhz: lectura.f0_mhz,
        nivel: lectura.nivel,
        origen: lectura.origen,
      },
      at: lectura.created_at,
    });
  }

  /** Genera las 3 mediciones consecutivas de f₀ (MHz) que corresponden a un Aₙₑ objetivo. */
  private buildSimulatedSamples(seed: EstacionSeed, tick: number, neRef: number): {
    muestrasF0: number[];
    fModHz: number;
  } {
    const fModHz = Number((335 + 30 * Math.sin(tick * 0.7 + seed.perfil.fase)).toFixed(1));
    if (seed.zona === 'zona_2') {
      const fBase = seed.perfil.f0RefMhz + 0.08 * Math.sin(tick * 0.4 + seed.perfil.fase);
      return {
        muestrasF0: [
          Number((fBase - 0.03).toFixed(3)),
          Number(fBase.toFixed(3)),
          Number((fBase + 0.04).toFixed(3)),
        ],
        fModHz,
      };
    }

    const rawAne = seed.perfil.baseAnePct + seed.perfil.oscilacionPct * Math.sin(tick * 0.55 + seed.perfil.fase);
    const targetAne = Math.max(0.3, Math.min(24, rawAne));
    const ratio = targetAne / 100;
    // De A_ne = (N_e2 - N_e1)/(N_e1 + N_e2) => N_e1 = N_e2 * (1 - r)/(1 + r)
    const ne1Target = neRef * ((1 - ratio) / (1 + ratio));
    const f0Center = Math.sqrt(9 * ne1Target);

    return {
      muestrasF0: [
        Number((f0Center - 0.04).toFixed(3)),
        Number((f0Center + 0.02).toFixed(3)),
        Number((f0Center + 0.01).toFixed(3)),
      ],
      fModHz,
    };
  }

  private async runSimulationCycle(initial: boolean) {
    this.tickCount += 1;
    const refs = ESTACIONES_SEED.filter((s) => s.zona === 'zona_2');
    const studies = ESTACIONES_SEED.filter((s) => s.zona === 'zona_1');
    const neRefByCiudad = new Map<string, number>();

    for (const ref of refs) {
      if (this.hasRecentHardware(ref.codigo)) {
        // Conservar lectura real de referencia de la estación física en esa ciudad
        const zonas = await this.listZonas(ref.ciudad);
        const realRef = zonas.find((z) => z.codigo === ref.codigo);
        if (realRef?.ultima_lectura) {
          neRefByCiudad.set(ref.ciudad, realRef.ultima_lectura.ne_zona);
          continue;
        }
      }
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(ref, this.tickCount, calcularNe(ref.perfil.f0RefMhz));
      const res = await this.registrarTrama(
        {
          codigo: ref.codigo,
          f_mod_hz: fModHz,
          muestras_f0_mhz: muestrasF0,
          origen: 'simulado',
        },
        'simulado',
      );
      neRefByCiudad.set(ref.ciudad, res.lectura.ne_zona);
    }

    if (initial) {
      // Evitar tormenta de notificaciones al arrancar el servidor; solo registrar estado inicial
      this.lastAlertEmitAt = Date.now();
    }

    for (const st of studies) {
      if (this.hasRecentHardware(st.codigo)) continue;
      const neRef = neRefByCiudad.get(st.ciudad) ?? calcularNe(st.perfil.f0RefMhz);
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(st, this.tickCount, neRef);
      await this.registrarTrama(
        {
          codigo: st.codigo,
          f_mod_hz: fModHz,
          muestras_f0_mhz: muestrasF0,
          origen: 'simulado',
        },
        'simulado',
      );
    }
  }

  private runMemorySimulationCycle(initial: boolean) {
    this.tickCount += 1;
    const refs = ESTACIONES_SEED.filter((s) => s.zona === 'zona_2');
    const studies = ESTACIONES_SEED.filter((s) => s.zona === 'zona_1');
    const neRefByCiudad = new Map<string, number>();

    for (const ref of refs) {
      if (this.hasRecentHardware(ref.codigo)) {
        const memRef = this.memEstaciones.find((e) => e.codigo === ref.codigo);
        if (memRef?.ultima_lectura) {
          neRefByCiudad.set(ref.ciudad, memRef.ultima_lectura.ne_zona);
          continue;
        }
      }
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(ref, this.tickCount, calcularNe(ref.perfil.f0RefMhz));
      const avg = muestrasF0.reduce((a, b) => a + b, 0) / muestrasF0.length;
      const muestrasNe = muestrasF0.map((f) => calcularNe(f));
      const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length).toFixed(4));
      const norm = normalizarTramaInput({
        codigo: ref.codigo,
        f_mod_hz: fModHz,
        muestras_f0_mhz: muestrasF0,
        origen: 'simulado',
      });
      this.registrarTramaMemory({
        norm,
        vmMv: Number((avg / 10).toFixed(4)),
        fModHz,
        f0Mhz: Number(avg.toFixed(4)),
        muestrasNe,
        neZona,
        origen: 'simulado',
      });
      neRefByCiudad.set(ref.ciudad, neZona);
    }

    if (initial) this.lastAlertEmitAt = Date.now();

    for (const st of studies) {
      if (this.hasRecentHardware(st.codigo)) continue;
      const neRef = neRefByCiudad.get(st.ciudad) ?? calcularNe(st.perfil.f0RefMhz);
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(st, this.tickCount, neRef);
      const avg = muestrasF0.reduce((a, b) => a + b, 0) / muestrasF0.length;
      const muestrasNe = muestrasF0.map((f) => calcularNe(f));
      const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length).toFixed(4));
      const norm = normalizarTramaInput({
        codigo: st.codigo,
        f_mod_hz: fModHz,
        muestras_f0_mhz: muestrasF0,
        origen: 'simulado',
      });
      this.registrarTramaMemory({
        norm,
        vmMv: Number((avg / 10).toFixed(4)),
        fModHz,
        f0Mhz: Number(avg.toFixed(4)),
        muestrasNe,
        neZona,
        origen: 'simulado',
      });
    }
  }
}

@Controller('co2')
class Co2Controller {
  constructor(private service: Co2Service) {}

  private assertDeviceKey(headerKey: string | undefined, body: unknown) {
    const expected = process.env.CO2_DEVICE_KEY?.trim();
    if (!expected) return;
    const bodyKey =
      body && typeof body === 'object' ? str((body as Record<string, unknown>).device_key) : '';
    if (headerKey?.trim() !== expected && bodyKey !== expected) {
      throw new UnauthorizedException({ error: 'Llave de dispositivo (x-device-key) inválida o faltante' });
    }
  }

  /** GET /api/co2/zonas?ciudad=manizales */
  @Get('zonas')
  zonas(@Query('ciudad') ciudad?: string) {
    return this.service.listZonas(ciudad);
  }

  /** GET /api/co2/lecturas?estacion_id=1&limit=15 */
  @Get('lecturas')
  lecturas(@Query('estacion_id') estacionId?: string, @Query('limit') limit?: string) {
    return this.service.listLecturas(estacionId, limit);
  }

  /** GET /api/co2/estado-red — Diagnóstico de dispositivos reales vs simulación */
  @Get('estado-red')
  estadoRed() {
    return this.service.getEstadoRed();
  }

  /** POST /api/co2/tramas — Ingesta IoT universal de la patente NC2022-0005468 */
  @Post('tramas')
  trama(@Headers('x-device-key') deviceKey: string | undefined, @Body() body: unknown) {
    this.assertDeviceKey(deviceKey, body);
    return this.service.registrarTrama(body ?? {}, 'hardware');
  }

  /** POST /api/co2/tramas/raw — Ingesta en texto plano CSV o clave-valor */
  @Post('tramas/raw')
  tramaRaw(@Headers('x-device-key') deviceKey: string | undefined, @Body() body: unknown) {
    this.assertDeviceKey(deviceKey, body);
    return this.service.registrarTrama(body ?? {}, 'hardware');
  }

  /** POST /api/co2/tramas/lote — Sincronización por lotes (hasta 100 tramas offline) */
  @Post('tramas/lote')
  tramasLote(@Headers('x-device-key') deviceKey: string | undefined, @Body() body: unknown) {
    this.assertDeviceKey(deviceKey, body);
    const items = Array.isArray(body)
      ? body
      : body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>).tramas)
        ? ((body as Record<string, unknown>).tramas as unknown[])
        : [];
    return this.service.registrarLote(items);
  }
}

@Module({
  controllers: [Co2Controller],
  providers: [Co2Service],
  exports: [Co2Service],
})
export class Co2Module {}
