# KPI — Detección de duplicados

> **Conjunto SINTÉTICO** generado por `scripts/kpi-duplicados.ts` (semilla 2026, 0 % de reportes sin dirección). No son datos reales.

- Eventos distintos: **300** · Reportes: **701** · Duplicados reales: **401**
- Ventana: 72 h · Cada reporte se compara con los anteriores, como en producción.
- Tiempo por reporte (contra 500 candidatos): **12.67 ms**

| Umbral | Precisión | Exhaustividad | F1 | VP | FP | FN | Enlazado a otro evento |
|---|---|---|---|---|---|---|---|
| 0.5 | 99.5 % | 95.0 % | 97.2 % | 381 | 2 | 20 | 0 |
| 0.55 | 99.5 % | 94.0 % | 96.7 % | 377 | 2 | 24 | 0 |
| 0.6 | 99.5 % | 93.3 % | 96.3 % | 374 | 2 | 27 | 0 |
| 0.65 | 99.5 % | 93.0 % | 96.1 % | 373 | 2 | 28 | 0 |
| 0.7 | 100.0 % | 79.1 % | 88.3 % | 317 | 0 | 84 | 0 |

Umbral en producción: `DUPLICADOS_UMBRAL=0.6`.
Exhaustividad = duplicados detectados y enlazados al evento correcto / duplicados reales.
Precisión = marcados correctamente / todos los marcados.

## Robustez (umbral 0.6, 3 semillas: 2026 · 7 · 99)

| Escenario | Precisión | Exhaustividad |
|---|---|---|
| Todos los reportes dicen la dirección | 99.5 – 100 % | 93.3 – 96.3 % |
| La mitad no la dice | 72.6 – 74.4 % | 68.3 – 69.9 % |
| Ninguno la dice | 56.0 – 59.5 % | 69.3 – 71.1 % |

Lectura: con dirección o datos concretos (cantidades) en el texto se supera el 90 %.
Sin ellos, dos casos del mismo barrio redactados igual son indistinguibles incluso
para una persona: el sistema los marca como "posible duplicado" y decide el operador.
El formulario "Necesito ayuda" ya pide la dirección (opcional si se marca el punto en el mapa)
y el detector la usa: conviene que sea obligatoria o muy visible.

Reproducir: `npx tsx scripts/kpi-duplicados.ts <semilla> <eventos> <fracción sin dirección>`.
