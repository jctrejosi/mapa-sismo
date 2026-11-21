# Los seis componentes del pitch

Contextos independientes para preparar el pitch y las diapositivas de **Monitor sísmico** (Hackathon UNAL Manizales 2026, Reto 5: datos, alerta y coordinación).

Cada archivo se puede leer solo: incluye qué evalúa el jurado, qué afirma el proyecto, qué evidencia existe en el repo y qué **no** se puede afirmar todavía.

| # | Componente | Puntos | Archivo |
|---|---|---|---|
| 1 | Problema y vertical | 20 | [01-problema-y-vertical.md](01-problema-y-vertical.md) |
| 2 | Prototipo de la solución | 25 | [02-prototipo.md](02-prototipo.md) |
| 3 | Conocimiento utilizado | 15 | [03-conocimiento.md](03-conocimiento.md) |
| 4 | Plan 30–90 días | 15 | [04-plan-30-90-dias.md](04-plan-30-90-dias.md) |
| 5 | Viabilidad y aliados | 15 | [05-viabilidad-y-aliados.md](05-viabilidad-y-aliados.md) |
| 6 | Impactos esperados | 10 | [06-impactos.md](06-impactos.md) |

## Reglas de estos documentos

1. **Ninguna cifra sin fuente o medición.** Lo que no está medido se marca `[POR MEDIR]`; lo que no está confirmado, `[POR CONFIRMAR]`.
2. **Se distingue lo implementado de lo planificado.** La tabla de estado usa siempre la evidencia del repo, no la intención.
3. **No se simula en vivo algo que no existe.** Si una pieza falla el sábado, se presenta como fase siguiente.
4. **Datos personales:** solo datos inventados y declarados; el tratamiento se explica con la Ley 1581 de 2012.

## Estado del proyecto al escribir estos documentos

| Pieza | Estado |
|---|---|
| Backend, base de datos, mapa en vivo, panel, app Android | Funcionando |
| Deduplicación con KPI medido sobre conjunto sintético | Funcionando |
| Verificación de fotos (hash, metadatos, visión) | Funcionando |
| Privacidad (teléfonos enmascarados) y métricas en vivo | Funcionando |
| Transcripción de voz y bot por voz | Funcionando |
| Nodo ESP32 y SOS por BLE | Prototipo |
| Cola offline e idempotencia | Pendiente |
| Canal SMS | Pendiente |
| Build iOS firmado | Pendiente |

## Otros documentos relacionados

- [`../pitch-y-guion-demo.md`](../pitch-y-guion-demo.md) — borrador del pitch y guion de la demo.
- [`../../VERIFICACION.md`](../../VERIFICACION.md) — duplicados, verificación de fotos y KPI medido.
- [`../../WHATSAPP.md`](../../WHATSAPP.md) — envíos y seguimiento por WhatsApp.
- [`../../CONTEXTO-PROYECTO.md`](../../CONTEXTO-PROYECTO.md) — contexto general del concurso y del equipo.
