import { Body, Controller, HttpCode, Module, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RutasService } from './rutas.service';

/**
 * Distancia por calles (OSRM) para ordenar reportes del más cercano al más lejano.
 * POST (no GET) para que la posición del usuario no quede en URLs ni en logs de acceso.
 */
@Controller('rutas')
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class RutasController {
  constructor(private readonly rutas: RutasService) {}

  @Post('cercanos')
  @HttpCode(200)
  cercanos(@Body() body: unknown) {
    return this.rutas.cercanos(body);
  }
}

@Module({ controllers: [RutasController], providers: [RutasService] })
export class RutasModule {}
