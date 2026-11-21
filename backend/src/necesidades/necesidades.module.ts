import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Throttle } from '@nestjs/throttler';
import { DB, Db } from '../db/database';
import { necesidades, puntosApoyo, sectores } from '../db/schema';
import { AdminGuard } from '../common/admin.guard';
import { emitAppEvent } from '../events/events.module';
import { asDate, asIso, nested } from '../common/serialize';
import { checkEditCode, genPin, isAdminEdit, str, toDate, toInt, today } from '../common/util';
import { notifyReporteWhatsapp, sendWhatsappText, toWhatsappNumber, whatsappConfigured } from '../common/whatsapp';
import { registrarAuditoria } from '../common/audit';
import { clasificarTipo } from '../common/clasificar';
import { camposDuplicado, detectarNecesidad } from '../duplicados/duplicados.module';
import { verificarImagen } from '../imagenes/imagenes.module';

type NecesidadBody = {
  pin?: string;
  sector_id?: unknown;
  tipo?: string;
  descripcion?: string;
  imagen?: string;
  evidencias?: unknown;
  fecha?: string;
  cantidad?: string;
  prioridad?: 'alta' | 'media' | 'baja';
  estado?: 'requiere' | 'atendida';
  reportado_por?: string;
  telefono_reporta?: string;
  responsable?: { nombre?: string; telefono?: string; fecha?: string } | null;
  responsable_nombre?: string;
  responsable_telefono?: string;
  fecha_compromiso?: string;
  direccion_sector?: string;
  visitor_id?: string;
};

/** Convierte las evidencias a [{ url, descripcion }]; la descripción es obligatoria. */
function toEvidencias(v: unknown): { url: string; descripcion: string }[] | null {
  if (!Array.isArray(v)) return null;
  const out: { url: string; descripcion: string }[] = [];
  for (const x of v) {
    if (typeof x === 'string') {
      const url = x.trim();
      if (url) out.push({ url, descripcion: 'Evidencia' });
      continue;
    }
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      const url = typeof o.url === 'string' ? o.url.trim() : '';
      const desc = typeof o.descripcion === 'string' ? o.descripcion.trim() : '';
      if (!url) continue;
      out.push({ url, descripcion: desc || 'Evidencia' });
    }
  }
  return out.length ? out : null;
}

@Injectable()
class NecesidadesService {
  constructor(@Inject(DB) private db: Db) {}

  private serialize(n: typeof necesidades.$inferSelect) {
    return {
      id: n.id,
      sector_id: n.sectorId,
      tipo: n.tipo,
      descripcion: n.descripcion ?? '',
      imagen: n.imagen ?? '',
      evidencias: (n.evidencias as { url: string; descripcion: string }[] | null) ?? [],
      // Punto de apoyo que adoptó el reporte (para que su PIN permita editarlo).
      ayuda_punto_apoyo_id: n.ayudaPuntoApoyoId ?? null,
      fecha: asDate(n.fecha),
      created_at: asIso(n.createdAt),
      cantidad: n.cantidad ?? '',
      prioridad: n.prioridad,
      estado: n.estado,
      responsable: nested(n.responsableNombre, n.responsableTelefono, n.fechaCompromiso),
      reportado_por: n.reportadoPor ?? '',
      telefono_reporta: n.telefonoReporta ?? '',
      // Posible duplicado (lo decide el operador): id del reporte parecido, puntaje y señales.
      posible_duplicado_de: n.posibleDuplicadoDe ?? null,
      similitud_duplicado: n.similitudDuplicado == null ? null : Number(n.similitudDuplicado),
      senales_duplicado: (n.senalesDuplicado as unknown[] | null) ?? [],
      verificacion_imagen: n.verificacionImagen ?? null,
      // El PIN nunca viaja en los listados públicos: se entrega solo al crear
      // (y el admin lo consulta por el endpoint protegido /admin/pins).
    };
  }

  async list(ciudad: unknown, sectorId?: number) {
    const sectorRows = await this.db
      .select({ id: sectores.id })
      .from(sectores)
      .where(eq(sectores.ciudad, str(ciudad) || 'manizales'));
    if (!sectorRows.length) return [];
    const ids = sectorRows.map((r) => r.id);
    const cond = sectorId
      ? and(inArray(necesidades.sectorId, ids), eq(necesidades.sectorId, sectorId))
      : inArray(necesidades.sectorId, ids);
    const rows = await this.db
      .select()
      .from(necesidades)
      .where(cond)
      .orderBy(desc(necesidades.createdAt));
    return rows.map((r) => this.serialize(r));
  }

  async get(id: number) {
    const rows = await this.db.select().from(necesidades).where(eq(necesidades.id, id)).limit(1);
    return rows.length ? rows[0] : null;
  }

  async create(b: NecesidadBody) {
    const sectorId = toInt(b.sector_id);
    const tipo = str(b.tipo);
    if (!sectorId) throw new BadRequestException({ error: 'Falta sector_id' });
    if (!tipo) throw new BadRequestException({ error: 'Falta el tipo de necesidad' });

    const existentes = await this.db.select({ pin: necesidades.pin }).from(necesidades);
    const pin = genPin(existentes.map((r) => r.pin));
    const [creada] = await this.db
      .insert(necesidades)
      .values({
        pin,
        sectorId,
        tipo,
        descripcion: str(b.descripcion) || null,
        imagen: str(b.imagen) || null,
        fecha: toDate(b.fecha) ?? today(),
        cantidad: str(b.cantidad) || null,
        prioridad: b.prioridad === 'alta' || b.prioridad === 'baja' ? b.prioridad : 'media',
        estado: b.estado === 'atendida' ? 'atendida' : 'requiere',
        reportadoPor: str(b.reportado_por) || null,
        telefonoReporta: str(b.telefono_reporta) || null,
        visitorId: str(b.visitor_id)?.slice(0, 64) || null,
      })
      .returning();
    // Marca de posible duplicado: nunca debe impedir que el reporte se cree.
    const dup = await detectarNecesidad(this.db, creada).catch((e) => {
      console.warn('[duplicados] necesidad:', (e as Error).message);
      return null;
    });
    const n = { ...creada, ...camposDuplicado(dup) };
    // Verificación de la foto en segundo plano (foto repetida + Groq); no retrasa la respuesta.
    if (n.imagen) void verificarImagen(this.db, 'necesidades', n.id);

    const sectorRow = await this.db
      .select({ ciudad: sectores.ciudad })
      .from(sectores)
      .where(eq(sectores.id, sectorId))
      .limit(1);
    emitAppEvent({
      type: 'necesidad',
      mensaje: `Nueva necesidad: ${tipo}`,
      ciudad: sectorRow[0]?.ciudad ?? 'manizales',
      item: { ...this.serialize(n), pin },
      at: new Date().toISOString(),
    });
    // Confirmación por WhatsApp con el código de edición
    notifyReporteWhatsapp(b.telefono_reporta, 'reporte de necesidad', pin, `Detalle: ${tipo}`);
    await registrarAuditoria(this.db, {
      tabla: 'necesidades', registroId: n.id, accion: 'create',
      datosNuevos: this.serialize(n), autor: 'usuario', codigo: pin,
      visitorId: str(b.visitor_id),
    });
    // Clasificación inteligente del tipo (ia-service + DeepSeek), en segundo
    // plano y silenciosa: valida el tipo elegido o clasifica "Otro" automáticamente.
    // Si el servicio no responde, el reporte queda con el tipo original.
    clasificarTipo(str(b.descripcion), tipo)
      .then((nuevoTipo) => {
        if (!nuevoTipo || nuevoTipo === tipo) return;
        return this.db
          .update(necesidades)
          .set({ tipo: nuevoTipo })
          .where(eq(necesidades.id, n.id))
          .catch(() => { /* noop */ });
      })
      .catch(() => { /* clasificación opcional */ });
    return { ...this.serialize(n), pin };
  }

  async updatePublic(id: number, b: NecesidadBody) {
    const row = await this.get(id);
    if (!row) throw new NotFoundException({ error: 'Necesidad no encontrada' });
    const esAdminEdit = isAdminEdit(b.pin);
    // El punto de apoyo que adoptó el reporte también puede editarlo con su PIN.
    let esPunto = false;
    if (!esAdminEdit && row.ayudaPuntoApoyoId && str(b.pin)) {
      const ptos = await this.db.select({ pin: puntosApoyo.pin }).from(puntosApoyo).where(eq(puntosApoyo.id, row.ayudaPuntoApoyoId)).limit(1);
      esPunto = ptos[0]?.pin === str(b.pin);
    }
    if (!checkEditCode(row.pin, b.pin) && !esPunto) {
      throw new ForbiddenException({ error: 'Código de edición incorrecto' });
    }
    const previo = this.serialize(row);
    // La dirección vive en el sector asociado; el PIN de la necesidad permite editarla.
    if (str(b.direccion_sector)) {
      await this.db
        .update(sectores)
        .set({ nombre: str(b.direccion_sector) })
        .where(eq(sectores.id, row.sectorId));
    }
    // El punto de apoyo asociado no puede cambiar el tipo ni la descripción del reporte.
    if (esPunto) {
      if (b.tipo !== undefined || b.descripcion !== undefined) {
        throw new ForbiddenException({ error: 'El punto de apoyo solo puede actualizar el estado y las evidencias' });
      }
    }
    const actualizado = await this.patch(id, b, false);
    await registrarAuditoria(this.db, {
      tabla: 'necesidades', registroId: id, accion: 'update',
      datosPrevios: previo, datosNuevos: actualizado,
      autor: esAdminEdit ? 'admin' : esPunto ? 'punto' : 'usuario',
      codigo: esAdminEdit ? 'ADMIN_EDIT' : str(b.pin), visitorId: str(b.visitor_id),
    });
    return actualizado;
  }

  /**
   * Valida el código de edición sin modificar nada. Devuelve si es válido y si
   * corresponde al punto de apoyo asociado (para restringir la edición en la UI).
   */
  async validarEdicion(id: number, pin: unknown) {
    const row = await this.get(id);
    if (!row) throw new NotFoundException({ error: 'Necesidad no encontrada' });
    const p = str(pin);
    if (isAdminEdit(p)) return { ok: true, es_punto: false };
    if (checkEditCode(row.pin, p)) return { ok: true, es_punto: false };
    if (row.ayudaPuntoApoyoId) {
      const ptos = await this.db.select({ pin: puntosApoyo.pin }).from(puntosApoyo).where(eq(puntosApoyo.id, row.ayudaPuntoApoyoId)).limit(1);
      if (ptos[0]?.pin && ptos[0].pin === p) return { ok: true, es_punto: true };
    }
    return { ok: false };
  }

  async adminUpdate(id: number, b: NecesidadBody) {
    const row = await this.get(id);
    if (!row) throw new NotFoundException({ error: 'Necesidad no encontrada' });
    const previo = this.serialize(row);
    const actualizado = await this.patch(id, b, true);
    await registrarAuditoria(this.db, {
      tabla: 'necesidades', registroId: id, accion: 'update',
      datosPrevios: previo, datosNuevos: actualizado, autor: 'admin',
      codigo: 'llave-admin',
    });
    return actualizado;
  }

  private async patch(id: number, b: NecesidadBody, esAdmin: boolean) {
    const set: Partial<typeof necesidades.$inferInsert> = {};
    if (b.tipo !== undefined) set.tipo = str(b.tipo);
    if (b.descripcion !== undefined) set.descripcion = str(b.descripcion) || null;
    if (b.imagen !== undefined) set.imagen = str(b.imagen) || null;
    if (b.evidencias !== undefined) set.evidencias = toEvidencias(b.evidencias);
    if (b.cantidad !== undefined) set.cantidad = str(b.cantidad) || null;
    if (b.fecha !== undefined) set.fecha = toDate(b.fecha) ?? today();
    if (b.prioridad !== undefined) {
      set.prioridad = b.prioridad === 'alta' || b.prioridad === 'baja' ? b.prioridad : 'media';
    }
    if (b.estado !== undefined) {
      set.estado = b.estado === 'atendida' ? 'atendida' : 'requiere';
    }
    if (esAdmin) {
      if (b.reportado_por !== undefined) set.reportadoPor = str(b.reportado_por) || null;
      if (b.telefono_reporta !== undefined) set.telefonoReporta = str(b.telefono_reporta) || null;
      const resp = b.responsable;
      if (resp !== undefined) {
        set.responsableNombre = resp ? str(resp.nombre) || null : null;
        set.responsableTelefono = resp ? str(resp.telefono) || null : null;
        set.fechaCompromiso = resp && resp.fecha ? toDate(resp.fecha) : null;
      }
      if (b.responsable_nombre !== undefined) set.responsableNombre = str(b.responsable_nombre) || null;
      if (b.responsable_telefono !== undefined) set.responsableTelefono = str(b.responsable_telefono) || null;
      if (b.fecha_compromiso !== undefined) set.fechaCompromiso = toDate(b.fecha_compromiso);
    }
    const [n] = await this.db.update(necesidades).set(set).where(eq(necesidades.id, id)).returning();
    return this.serialize(n);
  }

  async setEstado(id: number, estado: unknown) {
    if (estado !== 'requiere' && estado !== 'atendida') {
      throw new BadRequestException({ error: "Estado inválido (requiere o atendida)" });
    }
    const [n] = await this.db
      .update(necesidades)
      .set({ estado })
      .where(eq(necesidades.id, id))
      .returning();
    return this.serialize(n);
  }

  async setResponsable(id: number, nombre: unknown, telefono: unknown) {
    const n = str(nombre);
    if (!n) throw new BadRequestException({ error: 'Falta el nombre del responsable' });
    const [row] = await this.db
      .update(necesidades)
      .set({ responsableNombre: n, responsableTelefono: str(telefono) || null, fechaCompromiso: today() })
      .where(eq(necesidades.id, id))
      .returning();
    return row ? this.serialize(row) : null;
  }

  /**
   * "Yo puedo ayudar": solo pide el teléfono del voluntario y le envía por
   * WhatsApp los datos de quien necesita ayuda (teléfono + ubicación).
   */
  async ayudar(id: number, telefono: unknown) {
    const tel = str(telefono);
    const to = toWhatsappNumber(tel);
    if (!to) throw new BadRequestException({ error: 'Teléfono inválido: usa un número de 10 dígitos' });

    const row = await this.get(id);
    if (!row) throw new NotFoundException({ error: 'Necesidad no encontrada' });

    const sectorRows = await this.db
      .select({ nombre: sectores.nombre, ciudad: sectores.ciudad, lat: sectores.lat, lng: sectores.lng })
      .from(sectores)
      .where(eq(sectores.id, row.sectorId))
      .limit(1);
    const sector = sectorRows[0];

    // Registra al voluntario como responsable (sin pedirle su nombre)
    await this.db
      .update(necesidades)
      .set({ responsableNombre: 'Voluntario', responsableTelefono: tel, fechaCompromiso: today() })
      .where(eq(necesidades.id, id));

    const maps = sector ? `https://maps.google.com/?q=${sector.lat},${sector.lng}` : null;
    const cuerpo = [
      '🇨🇴 Monitor sísmico — ¡Gracias por ayudar!',
      `Información de quien necesita ayuda (${row.tipo}):`,
      row.telefonoReporta ? `📞 Teléfono: ${row.telefonoReporta}` : null,
      sector ? `📍 Ubicación: ${sector.nombre}` : null,
      maps ? `🗺️ Mapa: ${maps}` : null,
      'Coordina la entrega de la ayuda por WhatsApp o llamada.',
    ]
      .filter(Boolean)
      .join('\n');

    const enviado = whatsappConfigured() ? await sendWhatsappText(to, cuerpo) : false;

    emitAppEvent({
      type: 'necesidad',
      mensaje: `Alguien va a ayudar: ${row.tipo}`,
      ciudad: sector?.ciudad ?? 'manizales',
      at: new Date().toISOString(),
    });

    return { ok: true, whatsapp: enviado };
  }

  async clearResponsable(id: number) {
    const [row] = await this.db
      .update(necesidades)
      .set({ responsableNombre: null, responsableTelefono: null, fechaCompromiso: null })
      .where(eq(necesidades.id, id))
      .returning();
    return this.serialize(row);
  }

  async remove(id: number) {
    const row = await this.get(id);
    if (!row) throw new NotFoundException({ error: 'Necesidad no encontrada' });
    await this.db.delete(necesidades).where(eq(necesidades.id, id));
    await registrarAuditoria(this.db, {
      tabla: 'necesidades', registroId: id, accion: 'delete',
      datosPrevios: this.serialize(row), autor: 'admin', codigo: 'llave-admin',
    });
    return { ok: true };
  }

  /** Borrado público: exige el PIN que se le dio al usuario al publicar. */
  async removePublic(id: number, pin: unknown) {
    const row = await this.get(id);
    if (!row) throw new NotFoundException({ error: 'Necesidad no encontrada' });
    const esAdminEdit = isAdminEdit(pin);
    if (!checkEditCode(row.pin, pin)) {
      throw new ForbiddenException({ error: 'Código de edición incorrecto' });
    }
    await this.db.delete(necesidades).where(eq(necesidades.id, id));
    await registrarAuditoria(this.db, {
      tabla: 'necesidades', registroId: id, accion: 'delete',
      datosPrevios: this.serialize(row), autor: esAdminEdit ? 'admin' : 'usuario', codigo: esAdminEdit ? 'ADMIN_EDIT' : str(pin),
    });
    return { ok: true };
  }
}

@Controller('necesidades')
export class NecesidadesController {
  constructor(private readonly svc: NecesidadesService) {}

  @Get()
  list(@Query('ciudad') ciudad?: string, @Query('sector_id') sectorId?: string) {
    return this.svc.list(ciudad ?? 'manizales', toInt(sectorId) || undefined);
  }

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@Body() b: NecesidadBody) {
    return this.svc.create(b);
  }

  /** Edición pública: exige el PIN de la publicación (regla legada si no tiene). */
  @Patch(':id')
  update(@Param('id') id: string, @Body() b: NecesidadBody) {
    return this.svc.updatePublic(toInt(id), b);
  }

  /** Valida el código de edición sin modificar nada (¿es válido? ¿es el punto asociado?). */
  @Post(':id/validar-edicion')
  validarEdicion(@Param('id') id: string, @Body() b: { pin?: string }) {
    return this.svc.validarEdicion(toInt(id), b?.pin);
  }

  @Patch(':id/admin')
  @UseGuards(AdminGuard)
  adminUpdate(@Param('id') id: string, @Body() b: NecesidadBody) {
    return this.svc.adminUpdate(toInt(id), b);
  }

  @Patch(':id/estado')
  @UseGuards(AdminGuard)
  setEstado(@Param('id') id: string, @Body('estado') estado: unknown) {
    return this.svc.setEstado(toInt(id), estado);
  }

  @Post(':id/responsable')
  setResponsable(@Param('id') id: string, @Body() b: { nombre?: string; telefono?: string }) {
    return this.svc.setResponsable(toInt(id), b?.nombre, b?.telefono);
  }

  /** "Yo puedo ayudar": solo teléfono del voluntario + WhatsApp con los datos de quien necesita. */
  @Post(':id/ayudar')
  ayudar(@Param('id') id: string, @Body() b: { telefono?: string }) {
    return this.svc.ayudar(toInt(id), b?.telefono);
  }

  @Delete(':id/responsable')
  clearResponsable(@Param('id') id: string) {
    return this.svc.clearResponsable(toInt(id));
  }

  @Delete(':id')
  @UseGuards(AdminGuard)
  remove(@Param('id') id: string) {
    return this.svc.remove(toInt(id));
  }

  /** Borrado público con el PIN del usuario. */
  @Post(':id/eliminar')
  removePublic(@Param('id') id: string, @Body() b: { pin?: string }) {
    return this.svc.removePublic(toInt(id), b?.pin);
  }
}

@Module({
  controllers: [NecesidadesController],
  providers: [NecesidadesService],
  exports: [NecesidadesService],
})
export class NecesidadesModule {}
