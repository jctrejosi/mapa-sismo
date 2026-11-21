import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { PrivacidadInterceptor } from './common/privacidad';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard } from './common/throttler.guard';
import { DatabaseModule } from './db/database';
import { EventsModule } from './events/events.module';
import { AuthModule } from './auth/auth.module';
import { SectoresModule } from './sectores/sectores.module';
import { NecesidadesModule } from './necesidades/necesidades.module';
import { OfrecimientosModule } from './ofrecimientos/ofrecimientos.module';
import { MascotasModule } from './mascotas/mascotas.module';
import { CentrosModule } from './centros/centros.module';
import { NoticiasModule } from './noticias/noticias.module';
import { ViviendasModule } from './viviendas/viviendas.module';
import { DanosModule } from './danos/danos.module';
import { StatsModule } from './stats/stats.module';
import { UploadsModule } from './uploads/uploads.module';
import { ExportModule } from './export/export.module';
import { BotModule } from './bot/bot.module';
import { VozModule } from './voz/voz.module';
import { VisitasModule } from './visitas/visitas.module';
import { AuditoriaModule } from './audit/audit.module';
import { PuntosApoyoModule } from './puntos-apoyo/puntos-apoyo.module';
import { EventosModule } from './eventos/eventos.module';
import { VoluntariosModule } from './voluntarios/voluntarios.module';
import { BuscarModule } from './buscar/buscar.module';
import { ClicsModule } from './clics/clics.module';
import { PublicoModule } from './publico/publico.module';
import { ImagenesModule } from './imagenes/imagenes.module';
import { MetricasModule } from './metricas/metricas.module';
import { AjustesModule } from './ajustes/ajustes.module';
import { Co2Module } from './co2/co2.module';
import { SeguimientoModule } from './seguimiento/seguimiento.module';
import { DuplicadosModule } from './duplicados/duplicados.module';
import { RutasModule } from './rutas/rutas.module';

@Module({
  imports: [
    // Límites por IP: global alto (anti-inundación; el mapa recarga ~70
    // requests por ciclo de 30s y cada evento SSE dispara un refresh) y
    // 10/min en los endpoints sensibles (ver @Throttle en cada controlador).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 3000 }]),
    DatabaseModule,
    EventsModule,
    AuthModule,
    SectoresModule,
    NecesidadesModule,
    OfrecimientosModule,
    MascotasModule,
    CentrosModule,
    NoticiasModule,
    ViviendasModule,
    DanosModule,
    StatsModule,
    UploadsModule,
    ExportModule,
    BotModule,
    VozModule,
    VisitasModule,
    AuditoriaModule,
    PuntosApoyoModule,
    EventosModule,
    VoluntariosModule,
    BuscarModule,
    ClicsModule,
    PublicoModule,
    ImagenesModule,
    MetricasModule,
    AjustesModule,
    Co2Module,
    SeguimientoModule,
    DuplicadosModule,
    RutasModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    // Ley 1581: oculta los teléfonos privados en las respuestas públicas (ver common/privacidad.ts)
    { provide: APP_INTERCEPTOR, useClass: PrivacidadInterceptor },
  ],
})
export class AppModule {}
