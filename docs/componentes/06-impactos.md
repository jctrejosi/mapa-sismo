# Componente 6 · Impactos esperados (10 pts)

> Contexto independiente para la diapositiva 6 y la pregunta "¿qué cambia y cómo lo miden?".
> Proyecto: **Monitor sísmico** (`mapa-sismo`).
> Regla: **ningún número sin medición**. Todo indicador lleva fórmula, fuente, línea base y meta. Lo no medido se marca `[POR MEDIR]`.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿qué cambia y cómo medirlo?
- **Peso:** 10 de 100.
- **Qué mira:** beneficios concretos, resultados esperados, magnitud e **indicadores verificables**.

Un impacto bien delimitado y medido vale más que uno grandioso e indemostrable.

---

## 2. Cadena de impacto (no saltar eslabones)

```mermaid
graph TD
    A["Salida · reportes de daño consolidados por tres canales"] --> B["Resultado 1 · el operador ve el mapa completo antes"]
    A --> C["Resultado 2 · menos reportes duplicados y menos zonas sin visitar"]
    B --> D["Impacto · mejor asignación de visitas y recursos"]
    C --> D
    D --> E["Impacto final · respuesta más oportuna a la población afectada"]
```

**Regla de honestidad:** no medimos vidas salvadas. Medimos **reportes que llegan, tiempo hasta el mapa, duplicados evitados y cobertura de la evaluación**. Lo demás es hipótesis razonable y se declara como tal.

---

## 3. Indicadores que ya se calculan en vivo

`GET /api/metricas` (`backend/src/metricas/metricas.module.ts`) calcula todo desde la base, sin estimaciones. Es público porque solo expone agregados. Estructura real de la respuesta:

```jsonc
{
  "generado_en": "2026-11-21T00:00:00.000Z",
  "fuente": "Calculado en vivo desde la base de datos de la plataforma",
  "reportes":   { "necesidades": 0, "danos": 0, "ultimas_24h": 0 },
  "duplicados": { "marcados": 0, "descartados_por_operador": 0, "porcentaje_marcados": 0 },
  "fotos":      { "analizadas": 0, "verificadas": 0, "sospechosas": 0,
                  "sin_verificar": 0, "repetidas": 0, "generadas_ia": 0 },
  "atencion":   { "necesidades_atendidas": 0, "porcentaje_atendidas": 0,
                  "mediana_horas_hasta_atencion":   { "valor": null, "muestras": 0 },
                  "mediana_horas_hasta_voluntario": { "valor": null, "muestras": 0 } },
  "seguimiento":{ "preguntas_enviadas": 0, "respuestas_si": 0, "respuestas_no": 0 }
}
```

| Indicador | Definición | Fuente |
|---|---|---|
| Reportes recibidos | Necesidades + daños, y cuántos en 24 h | Tablas `necesidades`, `reportes_danos` |
| Posibles duplicados marcados | Reportes con `posible_duplicado_de` | Columnas de duplicados |
| Marcas descartadas por el operador | Auditoría del botón "No es duplicado" | `auditoria` |
| Fotos analizadas / sospechosas / repetidas / IA | Resultado de verificación | `verificacion_imagen` |
| Necesidades atendidas | Estado "atendida" y su porcentaje | `necesidades` |
| **Tiempo hasta la atención** | **Mediana** entre creación y primera marca "atendida" | `auditoria` (con nº de muestras) |
| **Tiempo hasta el primer voluntario** | **Mediana** entre creación y primer "Yo te ayudo" | `voluntarios` (con nº de muestras) |
| Seguimientos por WhatsApp | Preguntas enviadas y respuestas SÍ/NO | `auditoria` |

**Cómo usarlo en el pitch:** mostrar la pantalla, no una diapositiva. Y decir: "estas cifras son de **nuestros datos de prueba**, no de una emergencia real".

---

## 4. Indicadores nuevos que el piloto debe medir

Responden directamente al problema. Todos `[POR MEDIR]` hasta el simulacro.

| # | Indicador | Fórmula | Verificación | Meta propuesta |
|---|---|---|---|---|
| 1 | **Reportes que llegan sin datos móviles** | reportes en modo avión ÷ total | Registro del guion con marca de hora y modo de red | ≥ 30 % del total |
| 2 | **Tiempo desde el envío hasta el mapa** | `t_mapa − t_envio` (mediana y p90) | `creado_en_cliente` + `created_at` + SSE | Mediana < 60 s con red; < 5 min al reconectar |
| 3 | **Duplicados evitados** | marcados y confirmados ÷ duplicados reales del guion | Conjunto etiquetado del ejercicio | Precisión ≥ 90 % con dirección |
| 4 | **Reportes sin repreguntar** | con datos suficientes ÷ recibidos | Revisión del operador sobre una muestra | ≥ 80 % |
| 5 | **Reportes por voz a la primera** | dictados válidos ÷ intentos | Guion de frases fijas | ≥ 70 % `[ajustar]` |
| 6 | **Tasa de entrega de SMS** | con confirmación ÷ enviados | Log del proveedor + webhook | ≥ 95 % |
| 7 | **Cobertura de la evaluación** | sectores/comunas con reporte ÷ total del área | Cruce con división territorial | Aumento frente a la línea base |
| 8 | **Adopción del operador** | acciones en el panel por día de ejercicio | Auditoría del panel | Uso sostenido todo el simulacro |

**Nota sobre el indicador 3:** el 99,5–100 % actual se midió sobre un **conjunto sintético con dirección**; en campo bajará. La meta del piloto debe ser realista y declarar la condición.

---

## 5. Magnitud: cómo estimarla sin inventar

Se calcula con **variables del piloto**, no con supuestos:

```
Reportes adicionales que llegan
  = reportes del ejercicio × proporción sin datos (indicador 1)

Tiempo ahorrado en consolidar el mapa
  = mediana del método actual − mediana con el sistema (indicador 2)

Duplicados evitados
  = reportes marcados y confirmados (indicador 3)
```

Para escalar a un municipio, se usan **denominadores oficiales** (DANE: viviendas y población por comuna; UNGRD: reportes históricos) y se presentan **tres escenarios** con el mismo indicador:

| Escenario | Supuesto | Cómo se presenta |
|---|---|---|
| Conservador | Solo los reportes del piloto, sin extrapolar | "Con 50 reportes, X llegaron sin datos" |
| Base | Misma proporción sobre reportes históricos del municipio | "Si se mantiene la proporción, Y de Z reportes llegarían igual" |
| Optimista | Adopción por varias UGR | **Solo si** hay acuerdo con más de un aliado |

**Nunca** presentar el escenario optimista como resultado.

---

## 6. Diseño de medición del piloto

| Elemento | Decisión |
|---|---|
| **Línea base** | El mismo ejercicio con el método actual del aliado: llamadas, WhatsApp, planilla |
| **Comparación** | Antes/después en el mismo escenario; si se puede, asignación alternada de canales |
| **Instrumentación** | `created_at` en servidor, `creado_en_cliente` en dispositivo, log del webhook SMS, auditoría del panel |
| **Conjunto de prueba** | Datos inventados, guion fijo, semilla fija para el conjunto sintético |
| **Registro** | Planilla: hora de envío, hora en el mapa, canal, si requirió repregunta |
| **Análisis** | Medianas con nº de muestras; se advierte cuando son pocas |
| **Repositorio** | Script y resultado versionados, como ya se hizo con el KPI de duplicados |

**Criterio de éxito del piloto:** el operador prioriza 3 zonas con el tablero y declara que lo usaría otra vez (entrevista registrada). Resultado cualitativo verificable.

---

## 7. Alineación con marcos públicos

- **Marco de Sendai 2015–2030**, meta D: reducir daños a infraestructura crítica y la interrupción de servicios básicos. El indicador de consolidación de daños aporta a esa meta.
- **Ley 1523 de 2012** (gestión del riesgo en Colombia): articula con conocimiento del riesgo y manejo de desastres.
- **ODS 11** (ciudades resilientes) y **ODS 13** (acción por el clima), como marco de referencia, sin apropiarse de metas que no se miden aquí.

Estos marcos dan lenguaje común con entidades públicas; no sustituyen la medición propia.

---

## 8. Lo que no se puede afirmar

- No "reducimos muertes" ni "salvamos vidas": no hay diseño experimental para eso.
- No extrapolar el KPI sintético a una emergencia real.
- No cifras de adopción antes del piloto.
- No llamar "impacto" a una funcionalidad ("tiene cola offline" es una salida, no un resultado).
- Si una medición sale mal, **se reporta igual**: un porcentaje bajo explicado es más creíble que un éxito sin evidencia.

---

## 9. Guion de 40 segundos

> "Medimos cuatro cosas, no veinte. Primero, cuántos reportes llegan sin datos móviles. Segundo, cuánto tarda un reporte en verse en el mapa, con mediana y percentil 90. Tercero, cuántos duplicados se marcan y se confirman. Cuarto, cuántos reportes llegan completos sin repreguntar. Ya tenemos un tablero que calcula varias de estas cifras en vivo desde la base. En el simulacro medimos contra el método actual del aliado. Y no prometemos vidas salvadas: prometemos que el operador decide con el mapa completo, y lo podemos demostrar."

---

## 10. Checklist antes de congelar

- [ ] Cada indicador tiene fórmula, fuente y mecanismo de verificación.
- [ ] Hay línea base y criterio de comparación.
- [ ] Las metas están marcadas como propuestas hasta el piloto.
- [ ] Se dice que las cifras actuales son de datos de prueba.
- [ ] No hay promesas de vidas salvadas ni extrapolaciones sin fuente.
- [ ] El informe del piloto se compromete por escrito, salga bien o mal.
