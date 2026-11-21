import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { isAdminPass, isOwnerPass } from './util';

/**
 * Privacidad (Ley 1581 de 2012): las respuestas públicas no muestran los
 * teléfonos de quienes PIDEN ayuda o reportan (necesidades, daños, mascotas,
 * contactos de los sectores que crea cada reporte) ni de los voluntarios.
 * El contacto se hace con "Yo te ayudo", que avisa por WhatsApp a quien reportó.
 *
 * Siguen públicos los teléfonos que la gente publica PARA ser contactada
 * (ofrecimientos, viviendas) y los institucionales (puntos de apoyo, centros, eventos).
 * Con la clave de admin (header x-admin-password) se ve todo completo.
 */

/** "3001234567" -> "*** *** **67". Conserva los 2 últimos dígitos para que la persona reconozca el suyo. */
export function ocultarTelefono(t: unknown): string {
  const d = String(t ?? '').replace(/\D/g, '');
  return d ? `*** *** **${d.slice(-2)}` : '';
}

/** Claves que siempre son el teléfono de quien reporta o pide ayuda. */
const CLAVES_REPORTA = new Set(['telefono_reporta', 'telefono_reportante']);
/** En el buscador, resultados cuyo `telefono` es de quien reporta. */
const TIPOS_BUSCADOR = new Set(['necesidad', 'mascota', 'dano']);

/**
 * Copia de `data` con los teléfonos privados ocultos.
 * @param todoTelefono también oculta las claves `telefono` (p. ej. lista de voluntarios).
 */
export function ocultarDatos<T>(data: T, todoTelefono = false): T {
  const recorrer = (v: unknown, padre?: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => recorrer(x, padre));
    if (!v || typeof v !== 'object' || v instanceof Date) return v;
    const o = v as Record<string, unknown>;
    const ocultarTel =
      todoTelefono ||
      padre === 'responsable' || // voluntario que tomó una necesidad
      padre === 'contactos' || // contacto del sector (en reportes ciudadanos, quien reporta)
      (typeof o.tipo === 'string' && TIPOS_BUSCADOR.has(o.tipo) && 'tabla' in o); // resultado del buscador
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (CLAVES_REPORTA.has(k) || (k === 'telefono' && ocultarTel)) out[k] = x ? ocultarTelefono(x) : x;
      else out[k] = recorrer(x, k);
    }
    return out;
  };
  return recorrer(data) as T;
}

/** Oculta los teléfonos privados en las respuestas GET de quien no es admin. */
@Injectable()
export class PrivacidadInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ method: string; path?: string; url: string; headers: Record<string, unknown> }>();
    const pass = req.headers['x-admin-password'];
    if (req.method !== 'GET' || isAdminPass(pass) || isOwnerPass(pass)) return next.handle();
    const ruta = req.path ?? req.url;
    const todoTelefono = /^\/api\/voluntarios\b/.test(ruta);
    return next.handle().pipe(map((data) => ocultarDatos(data, todoTelefono)));
  }
}
