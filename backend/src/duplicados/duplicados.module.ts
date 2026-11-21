import { BadRequestException, Controller, Inject, Injectable, Module, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { and, desc, eq, gte, ne } from 'drizzle-orm';
import { DB, Db } from '../db/database';
import { necesidades, reportesDanos, sectores } from '../db/schema';
import { AdminGuard } from '../common/admin.guard';
import { emitAppEvent } from '../events/events.module';
import { registrarAuditoria } from '../common/audit';
import { toInt } from '../common/util';
import { mejorDuplicado, type ReporteComparable, type Senal } from './puntaje';

/**
 * Al crear una necesidad o un reporte de daños, busca reportes parecidos de las
 * últimas DUPLICADOS_VENTANA_HORAS horas (72 por defecto) en la misma ciudad.
 * Si alguno supera DUPLICADOS_UMBRAL (0.6), marca el nuevo como posible
 * duplicado con su puntaje y señales. No borra ni fusiona: decide el operador.
 */

const ventanaMs = () => Number(process.env.DUPLICADOS_VENTANA_HORAS ?? 72) * 3600_000;
const umbral = () => Number(process.env.DUPLICADOS_UMBRAL ?? 0.6);
const num = (v: string | null) => (v == null ? null : Number(v));

export type Duplicado = { id: number; puntaje: number; senales: Senal[] };

/** Columnas a guardar (y a mezclar en la respuesta del create). */
export function camposDuplicado(d: Duplicado | null) {
  return d
    ? { posibleDuplicadoDe: d.id, similitudDuplicado: d.puntaje.toFixed(2), senalesDuplicado: d.senales }
    : {};
}

export async function detectarNecesidad(
  db: Db,
  n: typeof necesidades.$inferSelect,
): Promise<Duplicado | null> {
  const [sector] = await db.select().from(sectores).where(eq(sectores.id, n.sectorId)).limit(1);
  if (!sector) return null;
  const filas = await db
    .select({ n: necesidades, lat: sectores.lat, lng: sectores.lng, lugar: sectores.nombre })
    .from(necesidades)
    .innerJoin(sectores, eq(sectores.id, necesidades.sectorId))
    .where(
      and(
        eq(sectores.ciudad, sector.ciudad),
        ne(necesidades.id, n.id),
        gte(necesidades.createdAt, new Date(Date.now() - ventanaMs())),
      ),
    )
    .orderBy(desc(necesidades.createdAt))
    .limit(500);

  // El formulario "Necesito ayuda" guarda la dirección como nombre del sector que crea
  // ("Reporte de ayuda" si no la dieron): se suma al texto porque distingue casos vecinos.
  const lugar = (nombre: string) => (nombre === 'Reporte de ayuda' ? '' : nombre);
  const comparable = (
    x: typeof necesidades.$inferSelect,
    lat: string | null,
    lng: string | null,
    nombreSector: string,
  ): ReporteComparable => ({
    id: x.id,
    tipo: x.tipo,
    texto: `${lugar(nombreSector)} ${x.descripcion ?? ''}`.trim(),
    telefono: x.telefonoReporta,
    sectorId: x.sectorId,
    lat: num(lat),
    lng: num(lng),
  });
  const dup = mejorDuplicado(
    comparable(n, sector.lat, sector.lng, sector.nombre),
    filas.map((f) => comparable(f.n, f.lat, f.lng, f.lugar)),
    umbral(),
  );
  if (!dup) return null;
  await db.update(necesidades).set(camposDuplicado(dup)).where(eq(necesidades.id, n.id));
  emitAppEvent({
    type: 'necesidad',
    mensaje: `🔁 Posible duplicado: necesidad #${n.id} se parece a #${dup.id}`,
    ciudad: sector.ciudad,
    item: { id: n.id, posible_duplicado_de: dup.id, similitud_duplicado: dup.puntaje },
    at: new Date().toISOString(),
  });
  return dup;
}

export async function detectarDano(
  db: Db,
  d: typeof reportesDanos.$inferSelect,
): Promise<Duplicado | null> {
  const filas = await db
    .select()
    .from(reportesDanos)
    .where(
      and(
        eq(reportesDanos.ciudad, d.ciudad),
        ne(reportesDanos.id, d.id),
        gte(reportesDanos.createdAt, new Date(Date.now() - ventanaMs())),
      ),
    )
    .orderBy(desc(reportesDanos.createdAt))
    .limit(500);

  const comparable = (x: typeof reportesDanos.$inferSelect): ReporteComparable => ({
    id: x.id,
    tipo: x.tipoInmueble,
    // La dirección también describe el lugar: ayuda cuando la descripción es corta.
    texto: `${x.direccion} ${x.descripcion ?? ''}`,
    telefono: x.telefonoReporta,
    lat: num(x.lat),
    lng: num(x.lng),
  });
  const dup = mejorDuplicado(comparable(d), filas.map(comparable), umbral());
  if (!dup) return null;
  await db.update(reportesDanos).set(camposDuplicado(dup)).where(eq(reportesDanos.id, d.id));
  emitAppEvent({
    type: 'dano',
    mensaje: `🔁 Posible duplicado: daño #${d.id} se parece a #${dup.id}`,
    ciudad: d.ciudad,
    item: { id: d.id, posible_duplicado_de: dup.id, similitud_duplicado: dup.puntaje },
    at: new Date().toISOString(),
  });
  return dup;
}

@Injectable()
class DuplicadosService {
  constructor(@Inject(DB) private db: Db) {}

  /** El operador descarta la marca: no era duplicado. */
  async descartar(tabla: string, id: number) {
    const t = tabla === 'necesidades' ? necesidades : tabla === 'reportes_danos' ? reportesDanos : null;
    if (!t) throw new BadRequestException({ error: 'tabla debe ser necesidades o reportes_danos' });
    const [fila] = await this.db
      .update(t)
      .set({ posibleDuplicadoDe: null, similitudDuplicado: null, senalesDuplicado: null })
      .where(eq(t.id, id))
      .returning({ id: t.id });
    if (!fila) throw new NotFoundException({ error: 'Reporte no encontrado' });
    await registrarAuditoria(this.db, {
      tabla,
      registroId: id,
      accion: 'update',
      datosNuevos: { posible_duplicado_de: null },
      autor: 'admin',
    });
    return { ok: true };
  }
}

@Controller('duplicados')
export class DuplicadosController {
  constructor(private readonly svc: DuplicadosService) {}

  @Post(':tabla/:id/descartar')
  @UseGuards(AdminGuard)
  descartar(@Param('tabla') tabla: string, @Param('id') id: string) {
    return this.svc.descartar(tabla, toInt(id));
  }
}

@Module({ controllers: [DuplicadosController], providers: [DuplicadosService] })
export class DuplicadosModule {}
