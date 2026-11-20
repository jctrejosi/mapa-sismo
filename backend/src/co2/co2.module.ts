import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Post,
  Query,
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

function normalizarCiudad(v: unknown): string | null {
  const c = str(v).toLowerCase();
  if (!c || c === 'all' || c === 'todas' || c === 'colombia') return null;
  return CIUDADES_VALIDAS.has(c) ? c : 'manizales';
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

type TramaBody = {
  codigo?: unknown;
  estacion_id?: unknown;
  vm_mv?: unknown;
  f_mod_hz?: unknown;
  f0_mhz?: unknown;
  muestras_f0_mhz?: unknown;
  muestras_ne?: unknown;
  origen?: unknown;
};

@Injectable()
class Co2Service implements OnModuleInit, OnModuleDestroy {
  private simTimer: NodeJS.Timeout | null = null;
  private tickCount = 0;
  private lastAlertEmitAt = 0;
  private lastNivelByCodigo = new Map<string, NivelCo2>();

  // Respaldo en memoria para asegurar continuidad incluso si PostgreSQL no está levantado.
  private memEstaciones: Array<ZonaCo2Dto & { perfil?: EstacionSeed['perfil'] }> = [];
  private memLecturas = new Map<number, LecturaCo2Dto[]>();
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

  /**
   * Endpoint oficial de ingesta IoT para tramas de la patente NC2022-0005468.
   * Recibe f₀ (1–20 MHz) y/o v_m (mV), calcula las 3 estimaciones de Nₑ,
   * compara contra la Zona 2 de referencia (Aₙₑ %) y emite alerta SSE si Aₙₑ > 10 %.
   */
  async registrarTrama(body: TramaBody, defaultOrigen: OrigenTramaCo2 = 'hardware') {
    const codigo = str(body.codigo);
    const estacionId = toInt(body.estacion_id, 0);
    if (!codigo && estacionId <= 0) {
      throw new BadRequestException({ error: 'Se requiere codigo o estacion_id de la estación' });
    }

    const origen: OrigenTramaCo2 = body.origen === 'simulado' ? 'simulado' : defaultOrigen;
    const fModInput = toNum(body.f_mod_hz);
    const fModHz = fModInput !== null && fModInput >= 300 && fModInput <= 400 ? Number(fModInput.toFixed(2)) : 350;

    // Resolver muestras de frecuencia o Ne según la etapa 610 (3 mediciones consecutivas)
    const muestrasF0Raw = Array.isArray(body.muestras_f0_mhz)
      ? body.muestras_f0_mhz.map((v) => toNum(v)).filter((v): v is number => v !== null && v > 0 && v <= 30)
      : [];
    const muestrasNeRaw = Array.isArray(body.muestras_ne)
      ? body.muestras_ne.map((v) => toNum(v)).filter((v): v is number => v !== null && v > 0)
      : [];

    const vmInput = toNum(body.vm_mv);
    const f0Input = toNum(body.f0_mhz);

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
      muestrasNe = muestrasNeRaw.length >= 3
        ? muestrasNeRaw.slice(0, 3).map((n) => Number(n.toFixed(4)))
        : [calcularNe(f0Mhz), calcularNe(f0Mhz), calcularNe(f0Mhz)];
    } else if (vmInput !== null && vmInput > 0 && vmInput <= 3) {
      vmMv = Number(vmInput.toFixed(4));
      f0Mhz = calcularFbMhz(vmMv);
      muestrasNe = muestrasNeRaw.length >= 3
        ? muestrasNeRaw.slice(0, 3).map((n) => Number(n.toFixed(4)))
        : [calcularNe(f0Mhz), calcularNe(f0Mhz), calcularNe(f0Mhz)];
    } else {
      throw new BadRequestException({
        error: 'Se requiere f0_mhz (1–20 MHz), muestras_f0_mhz o vm_mv (0.1–2.0 mV)',
      });
    }

    while (muestrasNe.length < 3) {
      muestrasNe.push(muestrasNe[muestrasNe.length - 1] ?? calcularNe(f0Mhz));
    }

    const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length).toFixed(4));

    try {
      const stations = await this.db.select().from(estacionesCo2);
      const station = codigo
        ? stations.find((s) => s.codigo === codigo)
        : stations.find((s) => s.id === estacionId);

      if (!station) {
        throw new NotFoundException({ error: 'Estación CO₂ no encontrada' });
      }

      const refStation =
        station.zona === 'zona_2'
          ? station
          : stations.find((s) => s.ciudad === station.ciudad && s.zona === 'zona_2') ?? null;

      let neReferencia = neZona;
      if (station.zona === 'zona_1' && refStation) {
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
      return this.registrarTramaMemory({ codigo, estacionId, vmMv, fModHz, f0Mhz, muestrasNe, neZona, origen });
    }
  }

  private registrarTramaMemory(params: {
    codigo: string;
    estacionId: number;
    vmMv: number;
    fModHz: number;
    f0Mhz: number;
    muestrasNe: number[];
    neZona: number;
    origen: OrigenTramaCo2;
  }) {
    const station = params.codigo
      ? this.memEstaciones.find((s) => s.codigo === params.codigo)
      : this.memEstaciones.find((s) => s.id === params.estacionId);
    if (!station) throw new NotFoundException({ error: 'Estación CO₂ no encontrada' });

    const refStation =
      station.zona === 'zona_2'
        ? station
        : this.memEstaciones.find((s) => s.ciudad === station.ciudad && s.zona === 'zona_2') ?? null;

    const neReferencia =
      station.zona === 'zona_2'
        ? params.neZona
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

    for (const st of studies) {
      const neRef = neRefByCiudad.get(st.ciudad) ?? calcularNe(st.perfil.f0RefMhz);
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(st, this.tickCount, neRef);
      const prevSuppress = initial;
      if (prevSuppress) {
        // Evitar tormenta de notificaciones al arrancar el servidor; solo registrar estado inicial
        this.lastAlertEmitAt = Date.now();
      }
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
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(ref, this.tickCount, calcularNe(ref.perfil.f0RefMhz));
      const avg = muestrasF0.reduce((a, b) => a + b, 0) / muestrasF0.length;
      const muestrasNe = muestrasF0.map((f) => calcularNe(f));
      const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length).toFixed(4));
      this.registrarTramaMemory({
        codigo: ref.codigo,
        estacionId: 0,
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
      const neRef = neRefByCiudad.get(st.ciudad) ?? calcularNe(st.perfil.f0RefMhz);
      const { muestrasF0, fModHz } = this.buildSimulatedSamples(st, this.tickCount, neRef);
      const avg = muestrasF0.reduce((a, b) => a + b, 0) / muestrasF0.length;
      const muestrasNe = muestrasF0.map((f) => calcularNe(f));
      const neZona = Number((muestrasNe.reduce((a, b) => a + b, 0) / muestrasNe.length).toFixed(4));
      this.registrarTramaMemory({
        codigo: st.codigo,
        estacionId: 0,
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

  /** POST /api/co2/tramas — Ingesta IoT de la patente NC2022-0005468 */
  @Post('tramas')
  trama(@Body() body: TramaBody) {
    return this.service.registrarTrama(body ?? {}, 'hardware');
  }
}

@Module({
  controllers: [Co2Controller],
  providers: [Co2Service],
  exports: [Co2Service],
})
export class Co2Module {}
