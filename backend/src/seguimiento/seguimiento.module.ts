import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { DB, Db } from '../db/database';
import { necesidades } from '../db/schema';
import { AdminGuard } from '../common/admin.guard';
import { emitAppEvent } from '../events/events.module';
import { registrarAuditoria } from '../common/audit';
import { toInt } from '../common/util';
import { sendWhatsappText, toWhatsappNumber, whatsappConfigured } from '../common/whatsapp';

/**
 * Seguimiento por WhatsApp de solicitudes antiguas sin atender.
 *
 * Cada hora busca necesidades en estado "requiere" con más de SEGUIMIENTO_DIAS
 * días y le pregunta a quien reportó si ya se resolvió. La respuesta llega por
 * el webhook de Vassago (POST /api/whatsapp/webhook):
 *   SÍ -> la necesidad pasa a "atendida".
 *   NO -> sube a prioridad "alta".
 *
 * Variables de entorno:
 *   SEGUIMIENTO_ACTIVO=true     enciende el envío automático (apagado por defecto)
 *   SEGUIMIENTO_DIAS=3          antigüedad mínima y espera entre preguntas
 *   SEGUIMIENTO_LOTE=20         máximo de mensajes por ronda (cuida el número)
 *   WHATSAPP_WEBHOOK_SECRET     clave que Vassago envía en x-webhook-secret
 */

const HORA_MS = 60 * 60 * 1000;
/** Marca en auditoria.codigo de los cambios hechos por una respuesta de seguimiento. */
export const CODIGO_AUDITORIA = 'wa-seguimiento';
const DIA_MS = 24 * HORA_MS;

/** Interpreta una respuesta de WhatsApp: SÍ/NO y, si viene, el código del reporte. */
export function parseRespuesta(texto: unknown): { respuesta: 'si' | 'no' | null; pin: string | null } {
  const t = String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  const pin = /\b(\d{4})\b/.exec(t)?.[1] ?? null;
  const palabra = /^[^a-z]*([a-z]+)/.exec(t)?.[1] ?? '';
  if (['si', 'sii', 'siii', 'ya', 'resuelta', 'resuelto'].includes(palabra)) return { respuesta: 'si', pin };
  if (['no', 'nop', 'noo', 'aun', 'todavia'].includes(palabra)) return { respuesta: 'no', pin };
  return { respuesta: null, pin };
}

type WebhookPayload = {
  event?: string;
  session_phone?: string;
  chat?: { id?: string; phone?: string | null; phone_number?: string | null; is_group?: boolean };
  message?: { phone?: string; body?: string; from_me?: boolean };
};

@Injectable()
class SeguimientoService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private corriendo = false;

  constructor(@Inject(DB) private db: Db) {}

  private get dias() {
    return Number(process.env.SEGUIMIENTO_DIAS ?? 3);
  }

  onModuleInit() {
    if (process.env.SEGUIMIENTO_ACTIVO !== 'true') return;
    this.timer = setInterval(() => void this.ronda(), HORA_MS);
    setTimeout(() => void this.ronda(), 30_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Pregunta a las solicitudes antiguas que no se han preguntado en los últimos N días. */
  async ronda(): Promise<number> {
    if (this.corriendo || !whatsappConfigured()) return 0;
    this.corriendo = true;
    try {
      const limite = new Date(Date.now() - this.dias * DIA_MS);
      const filas = await this.db
        .select()
        .from(necesidades)
        .where(
          and(
            eq(necesidades.estado, 'requiere'),
            isNotNull(necesidades.telefonoReporta),
            lt(necesidades.createdAt, limite),
            or(isNull(necesidades.seguimientoEnviadoAt), lt(necesidades.seguimientoEnviadoAt, limite)),
          ),
        )
        .orderBy(asc(necesidades.createdAt))
        .limit(Number(process.env.SEGUIMIENTO_LOTE ?? 20));

      let enviados = 0;
      for (const n of filas) {
        if (await this.preguntar(n)) enviados++;
        await new Promise((r) => setTimeout(r, 3000)); // espaciar envíos: menos riesgo de bloqueo
      }
      if (filas.length) console.log(`[seguimiento] ${enviados}/${filas.length} preguntas enviadas`);
      return enviados;
    } finally {
      this.corriendo = false;
    }
  }

  private async preguntar(n: typeof necesidades.$inferSelect): Promise<boolean> {
    const to = toWhatsappNumber(n.telefonoReporta);
    // Se marca aunque el teléfono sea inválido, para no reintentarlo cada hora.
    await this.db.update(necesidades).set({ seguimientoEnviadoAt: new Date() }).where(eq(necesidades.id, n.id));
    if (!to) return false;
    const cuerpo = [
      '🇨🇴 Estamos contigo — seguimiento de tu solicitud',
      `Tu solicitud de *${n.tipo}*${n.pin ? ` (código ${n.pin})` : ''} sigue abierta en el mapa.`,
      '¿Ya fue resuelta? Responde *SÍ* o *NO*.',
    ].join('\n');
    return sendWhatsappText(to, cuerpo);
  }

  /** Envío manual para un reporte (admin / demo). */
  async preguntarUno(id: number) {
    if (!whatsappConfigured()) throw new ServiceUnavailableException({ error: 'WhatsApp no está configurado' });
    const [n] = await this.db.select().from(necesidades).where(eq(necesidades.id, id)).limit(1);
    if (!n) throw new NotFoundException({ error: 'Necesidad no encontrada' });
    return { ok: true, whatsapp: await this.preguntar(n) };
  }

  /** Procesa un mensaje entrante reenviado por Vassago. */
  async recibir(p: WebhookPayload) {
    const msg = p?.message;
    if (!msg || msg.from_me || p.chat?.is_group) return { ok: true, accion: 'ignorado' };

    const { respuesta, pin } = parseRespuesta(msg.body);
    // El nuevo Vassago trae el número en chat.phone; el viejo usaba chat.phone_number.
    const phone = msg.phone || p.chat?.phone || p.chat?.phone_number || '';
    const responderA = phone || p.chat?.id || '';
    const n = await this.buscarNecesidad(phone, pin);

    if (!respuesta) {
      // Solo se aclara a quien tiene un seguimiento reciente; cualquier otro mensaje se ignora.
      const reciente = n?.seguimientoEnviadoAt && Date.now() - n.seguimientoEnviadoAt.getTime() < this.dias * DIA_MS;
      if (!n || !reciente) return { ok: true, accion: 'ignorado' };
      await sendWhatsappText(
        responderA,
        `Para actualizar tu solicitud de *${n.tipo}* responde solo *SÍ* (ya se resolvió) o *NO* (aún necesitas ayuda).`,
      );
      return { ok: true, accion: 'aclaracion', id: n.id };
    }

    if (!n) {
      await sendWhatsappText(
        responderA,
        'No encontramos tu solicitud. Responde *SÍ* o *NO* seguido del código de 4 dígitos que aparece en el mensaje de seguimiento.',
      );
      return { ok: true, accion: 'sin_solicitud' };
    }
    return this.aplicar(n, respuesta, responderA);
  }

  private async aplicar(n: typeof necesidades.$inferSelect, respuesta: 'si' | 'no', responderA: string) {
    const cambios =
      respuesta === 'si' ? { estado: 'atendida' as const } : { prioridad: 'alta' as const };
    const [nueva] = await this.db.update(necesidades).set(cambios).where(eq(necesidades.id, n.id)).returning();

    await registrarAuditoria(this.db, {
      tabla: 'necesidades',
      registroId: n.id,
      accion: 'update',
      datosPrevios: { estado: n.estado, prioridad: n.prioridad },
      datosNuevos: cambios,
      autor: 'usuario', // respondió quien reportó, por WhatsApp
      codigo: CODIGO_AUDITORIA, // para contarlo en /api/metricas
    });
    emitAppEvent({
      type: 'necesidad',
      mensaje: respuesta === 'si' ? `✅ Solicitud resuelta: ${n.tipo}` : `⚠️ Sigue sin resolver: ${n.tipo}`,
      ciudad: null,
      item: { id: nueva.id, estado: nueva.estado, prioridad: nueva.prioridad },
      at: new Date().toISOString(),
    });

    await sendWhatsappText(
      responderA,
      respuesta === 'si'
        ? '¡Qué bueno! Marcamos tu solicitud como resuelta. Gracias por avisarnos 💛'
        : 'Gracias por avisarnos. Subimos la prioridad de tu solicitud para que llegue ayuda pronto 🙏',
    );
    return { ok: true, accion: respuesta === 'si' ? 'atendida' : 'prioridad_alta', id: n.id };
  }

  /**
   * Busca la solicitud a la que se le preguntó: por código si lo trae el mensaje;
   * si no, por el teléfono de quien responde.
   */
  private async buscarNecesidad(phone: unknown, pin: string | null) {
    const preguntadas = await this.db
      .select()
      .from(necesidades)
      .where(and(eq(necesidades.estado, 'requiere'), isNotNull(necesidades.seguimientoEnviadoAt)))
      .orderBy(desc(necesidades.seguimientoEnviadoAt))
      .limit(500);
    if (pin) return preguntadas.find((n) => n.pin === pin) ?? null;
    const tel = toWhatsappNumber(phone);
    if (!tel) return null;
    return preguntadas.find((n) => toWhatsappNumber(n.telefonoReporta) === tel) ?? null;
  }
}

@Controller()
export class SeguimientoController {
  constructor(private readonly svc: SeguimientoService) {}

  /** Mensajes entrantes de WhatsApp reenviados por Vassago (BOT_WEBHOOK_URL). */
  @Post('whatsapp/webhook')
  webhook(@Headers('x-webhook-secret') secret: string | undefined, @Body() b: WebhookPayload) {
    const esperado = process.env.WHATSAPP_WEBHOOK_SECRET;
    if (!esperado || secret !== esperado) throw new ForbiddenException({ error: 'Webhook no autorizado' });
    return this.svc.recibir(b);
  }

  /** Dispara el seguimiento de una necesidad concreta (admin / demo). */
  @Post('seguimiento/:id/enviar')
  @UseGuards(AdminGuard)
  enviar(@Param('id') id: string) {
    return this.svc.preguntarUno(toInt(id));
  }

  /** Ejecuta una ronda completa ya (admin). Respeta SEGUIMIENTO_DIAS y SEGUIMIENTO_LOTE. */
  @Post('seguimiento/ronda')
  @UseGuards(AdminGuard)
  async ronda() {
    return { ok: true, enviados: await this.svc.ronda() };
  }
}

@Module({
  controllers: [SeguimientoController],
  providers: [SeguimientoService],
})
export class SeguimientoModule {}
