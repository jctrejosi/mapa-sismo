import {
  BadRequestException,
  Controller,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { and, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { DB, Db } from '../db/database';
import { necesidades, reportesDanos } from '../db/schema';
import { AdminGuard } from '../common/admin.guard';
import { emitAppEvent } from '../events/events.module';
import { toInt } from '../common/util';
import { analizarConGroq, groqConfigurado } from './groq';
import { decidir, type FotoRepetida, type VerificacionImagen } from './decision';
import { marcasEnArchivo } from './marcas-ia';

/**
 * Verificación de la foto de necesidades y reportes de daños, en segundo plano:
 *  1. Huella sha256: si la misma foto ya está en otro reporte, es sospechosa (sin internet).
 *  2. Marcas de IA en el archivo (IPTC, nombre del generador; ver marcas-ia.ts), sin internet.
 *  3. Groq (visión): ¿es coherente con el reporte? Ojo: en pruebas NO distinguió una
 *     imagen generada con IA muy realista; por eso la IA se detecta por metadatos.
 * Si Groq no responde, queda "sin_verificar" y se reintenta cada 10 minutos.
 * Nunca bloquea ni modifica el reporte: el operador decide.
 */

type Tabla = 'necesidades' | 'reportes_danos';
const TABLAS = { necesidades, reportes_danos: reportesDanos };
const MAX_BYTES = 5 * 1024 * 1024;

function mime(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 3).toString() === 'GIF') return 'image/gif';
  return null;
}

/** Bytes de la imagen guardada: URL (Cloudinary) o ruta local /uploads/... */
async function cargarImagen(ref: string): Promise<Buffer> {
  if (/^https?:\/\//.test(ref)) {
    // Solo Cloudinary (donde sube /api/uploads): el campo viene del usuario y una URL
    // arbitraria haría que el servidor pidiera direcciones internas (SSRF).
    if (new URL(ref).hostname !== 'res.cloudinary.com') throw new Error('Origen de imagen no permitido');
    const res = await fetch(ref, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`No se pudo descargar la imagen (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
  if (ref.startsWith('/uploads/')) {
    const dir = path.resolve(process.env.UPLOAD_DIR ?? 'uploads');
    return readFile(path.join(dir, path.basename(ref))); // basename: evita salir de la carpeta
  }
  throw new Error('Referencia de imagen no soportada');
}

/**
 * Busca la misma huella en un reporte ANTERIOR (de cualquiera de las dos tablas):
 * así el original nunca queda marcado como copia del que llegó después.
 */
async function buscarRepetida(db: Db, hash: string, tabla: Tabla, id: number, creado: Date): Promise<FotoRepetida | null> {
  for (const t of ['necesidades', 'reportes_danos'] as const) {
    const T = TABLAS[t];
    const [fila] = await db
      .select({ id: T.id })
      .from(T)
      .where(and(eq(T.imagenHash, hash), t === tabla ? lt(T.id, id) : lt(T.createdAt, creado)))
      .orderBy(T.id)
      .limit(1);
    if (fila) return { tabla: t, id: fila.id };
  }
  return null;
}

/** Verifica la foto de un reporte y guarda el resultado. No lanza: registra el error. */
export async function verificarImagen(db: Db, tabla: Tabla, id: number): Promise<VerificacionImagen | null> {
  try {
    const T = TABLAS[tabla];
    const [fila] = await db.select().from(T).where(eq(T.id, id)).limit(1);
    if (!fila?.imagen) return null;
    const tipo = 'tipo' in fila ? fila.tipo : fila.tipoInmueble;
    const descripcion = [('direccion' in fila ? fila.direccion : ''), fila.descripcion ?? ''].join(' ').trim();

    const buf = await cargarImagen(fila.imagen);
    if (buf.length > MAX_BYTES) throw new Error('Imagen demasiado grande para verificar');
    const tipoMime = mime(buf);
    if (!tipoMime) throw new Error('Formato de imagen no reconocido');
    const hash = createHash('sha256').update(buf).digest('hex');
    // La huella se guarda ya (antes de Groq, que tarda segundos) para que un reporte
    // creado justo después con la misma foto la encuentre.
    await db.update(T).set({ imagenHash: hash }).where(eq(T.id, id));
    const repetida = await buscarRepetida(db, hash, tabla, id, fila.createdAt);

    let analisis = null;
    let errorGroq: string | null = null;
    if (groqConfigurado()) {
      try {
        analisis = await analizarConGroq(`data:${tipoMime};base64,${buf.toString('base64')}`, tipo, descripcion);
      } catch (e) {
        errorGroq = (e as Error).message;
      }
    }
    const v = decidir(analisis, repetida, errorGroq, marcasEnArchivo(buf));
    await db.update(T).set({ imagenHash: hash, verificacionImagen: v }).where(eq(T.id, id));

    if (v.estado === 'sospechosa') {
      emitAppEvent({
        type: tabla === 'necesidades' ? 'necesidad' : 'dano',
        mensaje: `🖼️ Foto sospechosa en ${tabla === 'necesidades' ? 'necesidad' : 'daño'} #${id}`,
        ciudad: 'ciudad' in fila ? fila.ciudad : null,
        item: { id, verificacion_imagen: v },
        at: v.verificado_en,
      });
    }
    return v;
  } catch (e) {
    console.warn(`[imagenes] ${tabla} #${id}: ${(e as Error).message}`);
    return null;
  }
}

@Injectable()
class ImagenesService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private corriendo = false;

  constructor(@Inject(DB) private db: Db) {}

  onModuleInit() {
    if (!groqConfigurado()) return;
    this.timer = setInterval(() => void this.reintentar(), 10 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reintenta las que quedaron sin verificar (p. ej. el servidor estuvo sin internet). */
  async reintentar(): Promise<number> {
    if (this.corriendo) return 0;
    this.corriendo = true;
    let n = 0;
    try {
      for (const tabla of ['necesidades', 'reportes_danos'] as const) {
        const T = TABLAS[tabla];
        const pendientes = await this.db
          .select({ id: T.id })
          .from(T)
          .where(and(isNotNull(T.imagen), sql`${T.verificacionImagen}->>'estado' = 'sin_verificar'`))
          .limit(10);
        for (const p of pendientes) {
          const v = await verificarImagen(this.db, tabla, p.id);
          if (v && v.estado !== 'sin_verificar') n++;
        }
      }
    } finally {
      this.corriendo = false;
    }
    return n;
  }

  async verificarUna(tabla: string, id: number) {
    if (tabla !== 'necesidades' && tabla !== 'reportes_danos') {
      throw new BadRequestException({ error: 'tabla debe ser necesidades o reportes_danos' });
    }
    const v = await verificarImagen(this.db, tabla, id);
    if (!v) throw new NotFoundException({ error: 'Reporte sin foto o no se pudo leer la imagen' });
    return v;
  }
}

@Controller('imagenes')
export class ImagenesController {
  constructor(private readonly svc: ImagenesService) {}

  /** Verifica (o vuelve a verificar) la foto de un reporte. Admin. */
  @Post(':tabla/:id/verificar')
  @UseGuards(AdminGuard)
  verificar(@Param('tabla') tabla: string, @Param('id') id: string) {
    return this.svc.verificarUna(tabla, toInt(id));
  }

  /** Reintenta ya las que quedaron sin verificar. Admin. */
  @Post('reintentar')
  @UseGuards(AdminGuard)
  async reintentar() {
    return { ok: true, verificadas: await this.svc.reintentar() };
  }
}

@Module({ controllers: [ImagenesController], providers: [ImagenesService] })
export class ImagenesModule {}
