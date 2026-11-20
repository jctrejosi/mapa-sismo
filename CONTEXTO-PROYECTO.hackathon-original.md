# Contexto del proyecto · PMU Triaje · Hackathon UNAL Manizales 2026

Archivo para subir como conocimiento de un Proyecto en Claude Desktop (o pegar como primer mensaje en Gemini, DeepSeek u otra IA). Si trabajan en el repo con Claude Code, el `CLAUDE.md` del repo ya se carga solo; este archivo añade el porqué y el contexto del concurso.

## 1. El concurso
- Hackathon UNAL Manizales 2026, Reto 5 (vertical 5: Datos, alerta y coordinación). Pregunta del reto: ¿cómo convertir información dispersa en decisiones confiables y oportunas? Escenario: recuperación después de un terremoto en el Eje Cafetero.
- Fechas: viernes 20 y sábado 21 de noviembre de 2026. Mentoría 1: viernes 7:00 p. m. Mentoría 2: sábado 10:30 a. m. Pitch de selección: sábado 2:00–3:30 p. m. Pitch final: 4:00–5:00 p. m. Premiación: 5:15 p. m. ($8.000.000, $5.000.000 y $2.000.000).
- Fuente: https://hackathonunalmanizales.insforge.site/ (rúbrica en la sección 6.3 de las Bases, BAS-HACK-UNAL-2026 v1.2).

## 2. Qué evalúa el jurado (100 puntos)
Seis componentes; el pitch debe cubrirlos todos. Escala: excelente 100 %, sólido 75 %, parcial 50 %, incipiente 25 %, no evidenciado 0 %.

| # | Componente | Pts | Pregunta guía oficial | Nuestra respuesta |
| --- | --- | --- | --- | --- |
| 1 | Problema + vertical | 20 | ¿Qué necesidad concreta existe? | El operador del PMU recibe reportes dispersos, duplicados y falsos y no puede decidir a tiempo; dos cifras con fuente |
| 2 | Prototipo | 25 | ¿Cómo funciona la propuesta? | Demo en vivo: reporte sin red, sincronización, anonimización, triaje, mapa y decisión del operador |
| 3 | Conocimiento | 15 | ¿Qué ciencia, patentes o TIC utiliza? | Reglas, similitud de texto, anonimización, estándares abiertos; patente solo si los asesores confirman |
| 4 | Plan 30–90 días | 15 | ¿Cómo se convierte en piloto? | Tres fases con hito y métrica de validación; piloto con un PMU o UGR |
| 5 | Viabilidad + aliados | 15 | ¿Qué requiere y quién podría apoyar? | Costos bajos, riesgos con mitigación, aliados por tipo |
| 6 | Impactos | 10 | ¿Qué cambia y cómo medirlo? | Tiempo de consolidación del mapa, precisión de falsos y duplicados, reportes resueltos sin repreguntar |

## 3. El producto
PMU Triaje: tablero de comando situacional geoespacial para el PMU (Puesto de Mando Unificado). Recibe reportes ciudadanos desde una PWA offline-first, los anonimiza (Ley 1581 de 2012), detecta duplicados y falsos, asigna un puntaje de confiabilidad con señales explicadas, y muestra todo en un mapa para que un operador humano confirme, descarte o fusione.

Flujo: PWA ciudadana (P1) → API (P3) → triaje: anonimiza, deduplica, puntúa (P4) → PostGIS (P3) → tablero del PMU (P2) → decisión del operador.

KPI: tiempo de consolidación del mapa de daño; detección de falsos y duplicados > 90 %, medida sobre un conjunto sintético etiquetado (declarado como tal).

Extras opcionales si sobra tiempo: prioridad por zona (celdas H3), alerta CAP 1.2 exportable, sismo real de USGS como señal de corroboración.

## 4. Equipo y herramientas
| Persona | Rol | Carpeta y rama | Herramientas |
| --- | --- | --- | --- |
| Alvaro Nieto | P3 · API, BD e integración | `backend/app/api/`, `db/` · `feat/api-*` | Claude Pro |
| Miguel Betancouth | P4 · Triaje | `backend/app/triaje/` · `feat/triaje-*` | Claude Pro |
| Alejandro Rodríguez | P2 · Tablero y producto | `frontend/tablero/`, `docs/` · `feat/tablero-*` | Claude Pro, Copilot Pro, Gemini Plus, Perplexity Pro, OpenCode, modelo local de 4B |
| Felipe Grisales López | P1 · PWA ciudadana y diapositivas | `frontend/reporte/` · `feat/reporte-*` | Gemini Pro |
| Juan Carlos | P5 · Datos sintéticos, pruebas y QA | `datos/`, `backend/tests/` · `feat/datos-*` | DeepSeek |

Repo: https://github.com/alvarojnieto/hackathon-unal-2026

## 5. Dependencias y piezas falsas
| Quién | Necesita de | Mientras llega, usa |
| --- | --- | --- |
| Felipe | `POST /reportes` de Alvaro | Servidor falso local que cumple el contrato (201 la primera vez, 200 si repite `client_id`) |
| Alejandro | `GET /reportes` y `/zonas` | JSON de ejemplo con la forma del contrato |
| Alvaro | Triaje de Miguel | Stubs con las firmas acordadas |
| Miguel | Conjunto de Juan Carlos | 30 ejemplos a mano; versión mínima en 45 min |
| Juan Carlos | Formato de Miguel | Contrato y firmas; pruebas escritas contra las firmas |
| Alvaro (`/metricas`) | Script de Juan Carlos y evaluación de Miguel | Valores fijos marcados "provisional" |
| Felipe (diapositivas) | Textos de Alejandro | Plantilla con los seis títulos |

El único momento en que todos dependen de todos es C2 (integración). Un cambio silencioso del contrato o de las firmas es la causa más probable de un C2 fallido.

## 6. Contrato de datos y API (v0.1, borrador; dueño: P3)
JSON UTF-8, fechas ISO 8601 en UTC. Enumeraciones: `tipo` = estructura | derrumbe | agua | via | salud | otro; `severidad` 1–5; `estado` = nuevo | verificado | descartado | fusionado; `accion` = confirmar | descartar | fusionar.

Reporte de entrada (PWA → API):
```json
{
  "client_id": "uuid-v4 generado en el dispositivo",
  "creado_en_cliente": "2026-11-21T14:03:00Z",
  "lat": 5.0703, "lon": -75.5138, "precision_m": 25,
  "tipo": "derrumbe", "severidad": 4,
  "texto": "máx. 500 caracteres", "foto_id": null
}
```
No se piden nombre, teléfono ni documento; si aparecen en `texto`, P4 los elimina antes de guardar. Mismo `client_id` repetido = mismo reporte (200 con el existente).

Reporte de salida (API → tablero):
```json
{
  "id": 123, "client_id": "...", "recibido_en": "...",
  "lat": 5.0703, "lon": -75.5138, "h3": "88...",
  "tipo": "derrumbe", "severidad": 4,
  "texto_anonimizado": "...",
  "estado": "nuevo", "puntaje": 0.72,
  "senales": [{"nombre": "corroboracion_cercana", "valor": 0.8, "peso": 0.3}],
  "grupo_id": 45, "duplicado_de": null, "decision": null
}
```
Endpoints (prefijo `/api/v1`): `POST /reportes`, `POST /reportes/lote` (máx. 100), `GET /reportes?estado=&bbox=&desde=`, `GET /reportes/{id}`, `POST /reportes/{id}/decision`, `GET /zonas`, `GET /metricas`, `GET /stream` (SSE), `GET /alertas/{h3}.cap` (opcional). Errores: `{"error": {"codigo": "...", "detalle": "..."}}`.

Firmas de triaje (`backend/app/triaje/__init__.py`):
```python
def anonimizar(texto: str) -> str: ...
def deduplicar(nuevo: dict, existentes: list[dict]) -> dict:
    """-> {"grupo_id": int | None, "duplicado_de": int | None, "similitud": float}"""
def puntaje(nuevo: dict, contexto: list[dict]) -> dict:
    """-> {"puntaje": float (0 a 1), "senales": [{"nombre": str, "valor": float, "peso": float}]}"""
```
Formato del conjunto sintético: campos del contrato más `etiqueta` (real | duplicado | falso), `grupo_verdadero` y `origen: "sintetico"`, con semilla fija.

## 7. Reglas que Claude debe respetar al ayudar
1. Trabajar solo en la carpeta del dueño que pide ayuda; no tocar otras ni `CLAUDE.md` ni `docs/CONTRATO.md` sin avisar.
2. Respetar el contrato y las firmas; si algo falta, proponer el cambio en vez de inventar campos.
3. Una rama por tarea; commits pequeños; nunca `main`.
4. Cero datos personales reales en código, ejemplos, pruebas o prompts. Los datos de prueba son sintéticos y se declaran.
5. Debe funcionar sin IA externa; el LLM es opcional.
6. No afirmar métricas que no se hayan medido con el script del repo; declarar el origen de cada número.
7. La decisión final sobre un reporte es del operador humano.
8. Código simple, con pruebas en lo crítico (anonimización, deduplicación, puntaje, privacidad). No inventar librerías ni funciones: verificar que existen.
9. Si hay dos formas de hacerlo, elegir la más simple que cumpla antes del siguiente punto de control.

## 8. Puntos de control (el código se congela el sábado 1:00 p. m.)
C1 vie 7:00 p. m. (Mentoría 1) · C2 vie ~11:00 p. m. (un reporte del celular al mapa) · C3 sáb ~8:30 a. m. (offline y KPI) · C4 sáb 10:30 a. m. (Mentoría 2, seis componentes) · C5 sáb 1:00 p. m. (`main` congelado).

## 9. Mensajes de arranque por persona
Pegar al iniciar una sesión, después de cargar este archivo y el `CLAUDE.md`. Cambiar la tarea según el punto de control.

**Alvaro (P3).** "Soy Alvaro, P3. Mi carpeta es `backend/app/api/` y `db/`. Lee el contexto y el contrato. Tarea: escribir el esquema PostGIS y `POST /api/v1/reportes` idempotente por `client_id`, llamando a las firmas de triaje (stubs por ahora). No toques otras carpetas. Si el contrato debe cambiar, dímelo antes."

**Miguel (P4).** "Soy Miguel, P4. Mi carpeta es `backend/app/triaje/`. Lee el contexto. Tarea: publicar los stubs con las firmas y luego implementar `anonimizar` con pruebas (teléfonos, cédulas, correos y nombres frecuentes). Sin IA externa obligatoria. No toques otras carpetas."

**Alejandro (P2).** "Soy Alejandro, P2. Mi carpeta es `frontend/tablero/` y `docs/`. Lee el contexto. Tarea: esqueleto del tablero (Vite + MapLibre) que lea un JSON de ejemplo con la forma del contrato y muestre los reportes por estado y puntaje con el desglose de `senales`. La decisión final es del operador."

**Felipe (P1).** "Soy Felipe, P1. Mi carpeta es `frontend/reporte/`. Lee el contexto. Tarea: PWA (Vite + vite-plugin-pwa) con el formulario del contrato y cola offline en IndexedDB con `client_id` y sincronización por lotes, probada contra un servidor falso. No pidas datos personales."

**Juan Carlos (P5).** "Soy Juan Carlos, P5. Mis carpetas son `datos/` y `backend/tests/`. Lee el contexto. Tarea: generar un conjunto sintético etiquetado (real, duplicado, falso) con semilla fija y `origen: sintetico`, en el formato del contrato más `etiqueta` y `grupo_verdadero`; empieza con 30 filas. Todos los datos personales deben ser inventados."
