import { Controller, Get, Inject, Injectable, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, Db } from '../db/database';
import { CODIGO_AUDITORIA } from '../seguimiento/seguimiento.module';

/**
 * GET /api/metricas — cifras de impacto calculadas EN VIVO desde la base de
 * datos (nada estimado ni inventado). Solo números agregados: no expone datos
 * personales, por eso es pública (sirve para el tablero y el pitch).
 *
 * Fuentes:
 *  - reportes, duplicados y fotos: columnas de necesidades y reportes_danos.
 *  - tiempo hasta la atención: primera fila de auditoria en la que la necesidad
 *    pasa a estado "atendida" (por el panel, por quien reportó o por WhatsApp).
 *  - tiempo hasta el primer voluntario: tabla voluntarios.
 *  - seguimiento: necesidades.seguimiento_enviado_at y auditoria.codigo = CODIGO_AUDITORIA.
 * Las medianas indican cuántas muestras tienen ("muestras"): con pocas, no son concluyentes.
 */

type Fila = Record<string, string | number | null>;
const n = (v: unknown) => (v == null ? 0 : Number(v));
const horas = (v: unknown) => (v == null ? null : Math.round(Number(v) * 100) / 100);

@Injectable()
class MetricasService {
  constructor(@Inject(DB) private db: Db) {}

  private async una(q: ReturnType<typeof sql>): Promise<Fila> {
    const r = (await this.db.execute(q)) as unknown as { rows: Fila[] };
    return r.rows[0] ?? {};
  }

  async calcular() {
    const reportes = await this.una(sql`
      select
        (select count(*) from necesidades) as necesidades,
        (select count(*) from reportes_danos) as danos,
        (select count(*) from necesidades where created_at > now() - interval '24 hours')
          + (select count(*) from reportes_danos where created_at > now() - interval '24 hours') as ultimas_24h`);

    const duplicados = await this.una(sql`
      select
        (select count(*) from necesidades where posible_duplicado_de is not null)
          + (select count(*) from reportes_danos where posible_duplicado_de is not null) as marcados,
        -- Exactamente lo que registra POST /duplicados/:tabla/:id/descartar (las filas de
        -- create/update traen el reporte completo, que también tiene esa clave en null).
        (select count(*) from auditoria
          where tabla in ('necesidades', 'reportes_danos') and autor = 'admin'
            and datos_nuevos = '{"posible_duplicado_de": null}'::jsonb) as descartados_por_operador`);

    const fotos = await this.una(sql`
      with v as (
        select verificacion_imagen as x from necesidades where verificacion_imagen is not null
        union all select verificacion_imagen from reportes_danos where verificacion_imagen is not null)
      select
        count(*) as analizadas,
        count(*) filter (where x->>'estado' = 'verificada') as verificadas,
        count(*) filter (where x->>'estado' = 'sospechosa') as sospechosas,
        count(*) filter (where x->>'estado' = 'sin_verificar') as sin_verificar,
        count(*) filter (where x->'repetida_de' is not null and jsonb_typeof(x->'repetida_de') = 'object') as repetidas,
        count(*) filter (where x->>'tipo_imagen' = 'generada_por_ia') as generadas_ia
      from v`);

    const atencion = await this.una(sql`
      with primera as (
        select registro_id, min(created_at) as at from auditoria
        where tabla = 'necesidades' and accion = 'update' and datos_nuevos->>'estado' = 'atendida'
        group by registro_id),
      voluntario as (
        select registro_id, min(created_at) as at from voluntarios
        where tabla = 'necesidades' group by registro_id)
      select
        (select count(*) from necesidades where estado = 'atendida') as atendidas,
        (select count(*) from necesidades) as total,
        (select percentile_cont(0.5) within group (order by extract(epoch from p.at - n.created_at) / 3600)
           from primera p join necesidades n on n.id = p.registro_id where p.at >= n.created_at) as horas_atencion,
        (select count(*) from primera p join necesidades n on n.id = p.registro_id where p.at >= n.created_at) as muestras_atencion,
        (select percentile_cont(0.5) within group (order by extract(epoch from v.at - n.created_at) / 3600)
           from voluntario v join necesidades n on n.id = v.registro_id where v.at >= n.created_at) as horas_voluntario,
        (select count(*) from voluntario v join necesidades n on n.id = v.registro_id where v.at >= n.created_at) as muestras_voluntario`);

    const seguimiento = await this.una(sql`
      select
        (select count(*) from necesidades where seguimiento_enviado_at is not null) as preguntas_enviadas,
        (select count(*) from auditoria where codigo = ${CODIGO_AUDITORIA} and datos_nuevos->>'estado' = 'atendida') as respuestas_si,
        (select count(*) from auditoria where codigo = ${CODIGO_AUDITORIA} and datos_nuevos->>'prioridad' = 'alta') as respuestas_no`);

    const total = n(reportes.necesidades) + n(reportes.danos);
    return {
      generado_en: new Date().toISOString(),
      fuente: 'Calculado en vivo desde la base de datos de la plataforma',
      reportes: { necesidades: n(reportes.necesidades), danos: n(reportes.danos), ultimas_24h: n(reportes.ultimas_24h) },
      duplicados: {
        marcados: n(duplicados.marcados),
        descartados_por_operador: n(duplicados.descartados_por_operador),
        porcentaje_marcados: total ? Math.round((n(duplicados.marcados) / total) * 1000) / 10 : 0,
      },
      fotos: {
        analizadas: n(fotos.analizadas),
        verificadas: n(fotos.verificadas),
        sospechosas: n(fotos.sospechosas),
        sin_verificar: n(fotos.sin_verificar),
        repetidas: n(fotos.repetidas),
        generadas_ia: n(fotos.generadas_ia),
      },
      atencion: {
        necesidades_atendidas: n(atencion.atendidas),
        porcentaje_atendidas: n(atencion.total) ? Math.round((n(atencion.atendidas) / n(atencion.total)) * 1000) / 10 : 0,
        mediana_horas_hasta_atencion: { valor: horas(atencion.horas_atencion), muestras: n(atencion.muestras_atencion) },
        mediana_horas_hasta_voluntario: { valor: horas(atencion.horas_voluntario), muestras: n(atencion.muestras_voluntario) },
      },
      seguimiento: {
        preguntas_enviadas: n(seguimiento.preguntas_enviadas),
        respuestas_si: n(seguimiento.respuestas_si),
        respuestas_no: n(seguimiento.respuestas_no),
      },
    };
  }
}

@Controller('metricas')
export class MetricasController {
  constructor(private readonly svc: MetricasService) {}

  @Get()
  metricas() {
    return this.svc.calcular();
  }
}

@Module({ controllers: [MetricasController], providers: [MetricasService] })
export class MetricasModule {}
