import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  Module,
  Put,
  UseGuards,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Throttle } from '@nestjs/throttler';
import { DB, Db } from '../db/database';
import { ajustes } from '../db/schema';
import { AdminGuard } from '../common/admin.guard';
import { InternalGuard } from '../common/internal.guard';
import { str } from '../common/util';

/** Clave en la tabla `ajustes` donde vive la API key de DeepSeek. */
const CLAVE_DEEPSEEK = 'deepseek_api_key';

/** Variables de entorno que se aceptan como respaldo si el panel no ha guardado una clave. */
const DEEPSEEK_ENV_KEYS = ['DEEPSEEK_API_KEY_BOT', 'DEEPSEEK_API_KEY_IA_SERVICE'];

/** Muestra solo el final de la clave (nunca se devuelve completa al frontend). */
function mask(key: string): string {
  if (!key) return '';
  return key.length <= 8 ? '••••' : `••••••••${key.slice(-4)}`;
}

@Injectable()
class AjustesService {
  constructor(@Inject(DB) private db: Db) {}

  private async valor(clave: string): Promise<{ valor: string; actualizadoEn: Date | null }> {
    const rows = await this.db.select().from(ajustes).where(eq(ajustes.clave, clave)).limit(1);
    return { valor: rows[0]?.valor ?? '', actualizadoEn: rows[0]?.actualizadoEn ?? null };
  }

  /** Primera clave de DeepSeek definida en el entorno de este proceso. */
  private envKey(): string {
    for (const name of DEEPSEEK_ENV_KEYS) {
      const value = process.env[name]?.trim();
      if (value) return value;
    }
    return '';
  }

  /** Estado para el panel: nunca expone la clave, solo el origen y una pista. */
  async estadoIa() {
    const { valor, actualizadoEn } = await this.valor(CLAVE_DEEPSEEK);
    const env = this.envKey();
    const origen = valor ? 'db' : env ? 'env' : 'ninguna';
    return {
      configurada: Boolean(valor || env),
      origen,
      preview: mask(valor || env),
      actualizado_en: actualizadoEn ? actualizadoEn.toISOString() : null,
    };
  }

  /** Guarda (o reemplaza) la clave administrada desde el panel. */
  async guardarIa(apiKey: unknown) {
    const key = str(apiKey);
    if (key.length < 8) {
      throw new BadRequestException({ error: 'La API key de DeepSeek no es válida.' });
    }
    if (key.length > 500) {
      throw new BadRequestException({ error: 'La API key de DeepSeek es demasiado larga.' });
    }
    await this.db
      .insert(ajustes)
      .values({ clave: CLAVE_DEEPSEEK, valor: key })
      .onConflictDoUpdate({
        target: ajustes.clave,
        set: { valor: key, actualizadoEn: new Date() },
      });
    return this.estadoIa();
  }

  /** Elimina la clave guardada; los servicios vuelven a la de su .env. */
  async borrarIa() {
    await this.db.delete(ajustes).where(eq(ajustes.clave, CLAVE_DEEPSEEK));
    return this.estadoIa();
  }

  /** Clave efectiva para bot e ia-service ('' = que usen la de su .env). */
  async claveInterna() {
    const { valor } = await this.valor(CLAVE_DEEPSEEK);
    return { api_key: valor };
  }
}

@Controller('admin/ajustes')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
@UseGuards(AdminGuard)
export class AjustesAdminController {
  constructor(private readonly svc: AjustesService) {}

  @Get('ia')
  estadoIa() {
    return this.svc.estadoIa();
  }

  @Put('ia')
  guardarIa(@Body() body: Record<string, unknown>) {
    return this.svc.guardarIa(body?.['api_key']);
  }

  @Delete('ia')
  borrarIa() {
    return this.svc.borrarIa();
  }
}

/** Endpoint interno: solo el bot y el ia-service (token compartido). */
@Controller('internal')
@UseGuards(InternalGuard)
export class InternalController {
  constructor(private readonly svc: AjustesService) {}

  @Get('llm-key')
  llmKey() {
    return this.svc.claveInterna();
  }
}

@Module({
  controllers: [AjustesAdminController, InternalController],
  providers: [AjustesService],
})
export class AjustesModule {}
