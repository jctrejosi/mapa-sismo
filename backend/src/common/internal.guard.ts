import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';

/**
 * Token compartido entre el backend y los servicios internos (bot Sísmico e
 * ia-service). Se usa para que solo ellos puedan leer la API key administrada
 * desde el panel sin exponerla a Internet.
 *
 * Orden de búsqueda: `INTERNAL_TOKEN` → `ADMIN_PASSWORD` → `OWNER_PASSWORD`.
 * Si ninguno está definido, el endpoint queda deshabilitado y los servicios
 * siguen usando la clave de su propio .env.
 */
export function internalToken(): string {
  return (
    process.env.INTERNAL_TOKEN?.trim() ||
    process.env.ADMIN_PASSWORD?.trim() ||
    process.env.OWNER_PASSWORD?.trim() ||
    ''
  );
}

/** Exige el header `x-internal-token` con el token interno del backend. */
@Injectable()
export class InternalGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = internalToken();
    const req = context.switchToHttp().getRequest();
    const provided = String((req.headers as Record<string, unknown>)['x-internal-token'] ?? '').trim();
    if (!expected || provided.length !== expected.length) {
      throw new UnauthorizedException({ error: 'No autorizado' });
    }
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff !== 0) throw new UnauthorizedException({ error: 'No autorizado' });
    return true;
  }
}
