# Componente 4 · Plan 30–90 días (15 pts)

> Contexto independiente para la diapositiva 4 y la pregunta "¿cómo se convierte en piloto?".
> Proyecto: **Monitor sísmico** (`mapa-sismo`).
> Principio: un plan se evalúa por **hitos verificables**, no por una lista de deseos.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿cómo se convierte en piloto?
- **Peso:** 15 de 100.
- **Qué mira:** hitos, entregables, responsables, recursos y **mecanismo de validación** de cada fase; y que el plan sea creíble para un equipo pequeño.

---

## 2. Punto de partida real (no se planifica lo que ya existe)

**Ya hecho** (no consume el plan):

- Backend, base de datos, mapa en vivo (SSE), panel y app Android.
- Deduplicación con KPI medido, verificación de fotos, privacidad Ley 1581, métricas en vivo y transcripción de voz.

**Pendiente al iniciar el plan:**

1. Cola offline persistente con idempotencia (`client_id`).
2. Canal SMS (entrada y confirmación).
3. Voz integrada al flujo de reporte dentro de la app.
4. Build iOS firmado y probado en dispositivo.
5. Pruebas automáticas de lo crítico y un guion de pruebas fijo.
6. Piloto con una UGR o un PMU.

> Nota: `CONTEXTO-PROYECTO.md` listaba deduplicación y fotos como fuera de alcance; el repo ya las tiene. La diapositiva refleja el repo, no el documento viejo.

---

## 3. Las tres fases

```mermaid
gantt
    title Plan 30–90 días (fechas de referencia; ajustar al calendario del piloto)
    dateFormat YYYY-MM-DD
    axisFormat %d-%m
    section Fase 1 · Endurecer
    Offline e idempotencia            :a1, 2026-11-24, 30d
    SMS entrada y salida               :a2, 2026-11-24, 30d
    Voz en el flujo de reporte         :a3, 2026-12-01, 20d
    iOS en TestFlight                  :a4, 2026-12-08, 16d
    Pruebas y guion fijo               :a5, 2026-12-01, 23d
    section Fase 2 · Piloto
    Acuerdo con UGR o PMU              :b1, 2026-12-24, 15d
    Simulacro controlado               :b2, 2027-01-08, 22d
    Ajustes con usuarios               :b3, 2027-01-15, 15d
    section Fase 3 · Ampliar
    Puntaje de confiabilidad           :c1, 2027-02-01, 30d
    PostGIS y alertas CAP              :c2, 2027-02-08, 23d
```

### Fase 1 · Endurecer (días 1–30)

| Campo | Detalle |
|---|---|
| **Hito** | Un reporte creado sin red se sincroniza al volver la conexión **sin duplicados**, y entra otro por SMS; la app corre en TestFlight |
| **Entregables** | Cola IndexedDB con `client_id` y reintento con espera creciente; migración `client_id` única y anulable en `reportes_danos`; `sms.ts` con la forma de `whatsapp.ts`; webhook `POST /api/sms/entrante`; botón de micrófono en la app; build iOS firmado |
| **Responsables** | Juan Carlos (offline), Alvaro (SMS), Miguel (voz), Alejandro (iOS y textos), Felipe (patentes) |
| **Recursos** | 4–6 h/semana por persona; 1 iPhone físico; cuenta SMS con plan de prueba; TestFlight; VPS actual (`docker-compose.yml`: `db`, `backend`, `web`, `admin`) |
| **Validación** | Guion fijo: **modo avión → 10 reportes con 3 reintentos → reconectar → 10 filas, 0 duplicados**. Pruebas automáticas de idempotencia, cola y parser de SMS |
| **Criterio de salida (DoD)** | 100 % de los reportes del guion llegan una sola vez; la cola sobrevive al cierre de la app |

### Fase 2 · Piloto controlado (días 31–60)

| Campo | Detalle |
|---|---|
| **Hito** | Una UGR o un PMU usa el sistema en un **simulacro** y completa la evaluación de daños con él |
| **Entregables** | Acuerdo de uso y tratamiento de datos; manual de 2 páginas para el operador; tablero configurado para su jurisdicción; informe del simulacro con cifras |
| **Responsables** | Alejandro (producto y relación con el aliado), Juan Carlos (soporte técnico), Alvaro (canales), todo el equipo en el simulacro |
| **Recursos** | 1 facilitador del aliado; 10–20 reportantes voluntarios con datos inventados; 2 dispositivos propios; sala del simulacro |
| **Validación** | Medir en vivo: tiempo hasta el mapa, reportes sin datos, reportes sin repreguntar, duplicados marcados vs. confirmados, intentos fallidos |
| **Criterio de salida** | El operador prioriza 3 zonas con el tablero y declara que lo usaría otra vez (entrevista registrada) |

### Fase 3 · Ampliar (días 61–90)

| Campo | Detalle |
|---|---|
| **Hito** | Puntaje de confiabilidad, PostGIS y exportación de alertas en CAP 1.2 |
| **Entregables** | Puntaje de confiabilidad con señales; deduplicación espacial; endpoint de alerta CAP; correlación con un evento real de USGS |
| **Responsables** | Miguel (puntaje y voz), Juan Carlos (PostGIS y datos sintéticos), Alvaro (API y CAP), Felipe (estado del arte y protección) |
| **Recursos** | Conjunto sintético ampliado; PostGIS en el servidor; tiempo de revisión |
| **Validación** | Detección de falsos y duplicados **> 90 %** sobre conjunto sintético etiquetado, semilla fija, en dos semillas |
| **Criterio de salida** | KPI reproducible en el repo y comparado contra el umbral actual |

---

## 4. Responsables y entregables (mapeo concreto)

| Persona | Entrega principal | Archivos / carpeta |
|---|---|---|
| Juan Carlos | Cola offline + idempotencia + migración | `interfaz web movile/src/api/`, `store.ts`, `backend/src/db/` |
| Alvaro | Canal SMS (webhook + `sms.ts`) | `backend/src/sms/`, `backend/src/common/sms.ts` |
| Miguel | Voz en el flujo de reporte | `bot/app/`, `interfaz web movile/src/voice/`, `ChatbotWidget.tsx` |
| Alejandro | iOS firmado + textos del pitch | `interfaz web movile/ios/`, `capacitor.config.ts`, `docs/` |
| Felipe | Estudio de patentes | `docs/patentes/` |

---

## 5. Detalle de las primeras cuatro semanas

| Semana | Foco | Entregable concreto | Quién |
|---|---|---|---|
| 1 | Contratos y esqueletos | Esquema de cola; migración `client_id`; `sms.ts` con envío simulado que escribe en log; prueba de STT en navegador | Juan Carlos, Alvaro, Miguel |
| 2 | Integración mínima | Reporte sin red que se envía al reconectar; SMS entrante que crea reporte y responde radicado; micrófono que dicta y envía a `/chat` | Juan Carlos, Alvaro, Miguel |
| 3 | Robustez | Sin duplicados al reintentar; SMS mal formado con respuesta de ayuda; respuesta hablada y manejo de errores; primer build iOS | Juan Carlos, Alvaro, Miguel, Alejandro |
| 4 | Evidencia | Guion de pruebas fijo ejecutado; TestFlight; estudio de patentes con conclusión; textos de los seis componentes | Todos |

---

## 6. Diseño del piloto (lo que hace válido el componente)

| Elemento | Decisión propuesta |
|---|---|
| **Sitio** | Una UGR municipal o un PMU del Eje Cafetero (por confirmar con la UNAL) |
| **Tipo de ejercicio** | Simulacro de evaluación de daños, no emergencia real |
| **Muestra** | 10–20 reportantes, 30–50 reportes, 2 canales por reporte cuando sea posible |
| **Datos** | Inventados y declarados; ningún dato personal real |
| **Comparación** | Línea base: mismo ejercicio con el método actual del aliado (llamadas/WhatsApp/planilla) |
| **Ética** | Aviso de privacidad visible; consentimiento del aliado; no sustituye el 123 |
| **Cierre** | Informe de 2 páginas con cifras, fallas y decisión (continuar / ajustar) |

**Lo que el piloto debe responder:** ¿el operador decide más rápido y con menos huecos que con su método actual?

---

## 7. Gobernanza y disciplina de trabajo

- Una rama por tarea, commits pequeños, nunca directo a `master`.
- Revisión semanal de 30 minutos: qué se cerró, qué se bloqueó, qué cambia de contrato.
- Los contratos entre frentes (`client_id`, forma de `sms.ts`, payload de voz) se congelan al final de la semana 1; cambiarlos exige aviso.
- Cada fase cierra con un documento de una página: hito, evidencia, desviación y decisión.

---

## 8. Riesgos del calendario y contingencia

| Riesgo | Impacto | Contingencia |
|---|---|---|
| Proveedor SMS sin webhooks o sin cobertura en Colombia | Alto | Elegir en la semana 1 entre 2 opciones; mientras, envío simulado con la misma firma |
| Voz no funciona en el WebView de iOS | Medio | Plugin nativo de Capacitor o dictado desde el navegador |
| Build iOS consume más de lo previsto | Medio | Android como canal principal del piloto; iOS en fase 2 |
| La UGR no responde | Alto | Simulacro interno con el equipo y un experto invitado; seguir buscando aliado |
| Equipo se dispersa post-hackathon | Medio | Un responsable por fase y revisión semanal fija |
| Se promete de más en el pitch | Alto | Congelar el guion con la regla "fase siguiente" |

---

## 9. Guion de 45 segundos

> "Tenemos 90 días y tres hitos. Día 30: un reporte enviado sin red llega una sola vez al reconectar, y entra otro por SMS; validado con un guion fijo de diez reportes y tres reintentos, con prueba automática. Día 60: un simulacro con una UGR, midiendo tiempo hasta el mapa y reportes completados sin repreguntar. Día 90: puntaje de confiabilidad y alertas CAP, con el KPI de duplicados y falsos por encima del 90 % sobre un conjunto sintético declarado. Cada fase tiene dueño y criterio de salida; si no se cumple, no se avanza."

---

## 10. Checklist antes de congelar

- [ ] Cada fase tiene **hito, entregable, responsable, recurso y validación**.
- [ ] La validación es un procedimiento reproducible, no una opinión.
- [ ] El plan no incluye como pendiente nada que ya esté en el repo.
- [ ] El piloto tiene sitio propuesto, tamaño de muestra y criterio de éxito.
- [ ] Hay plan B para SMS, iOS y aliado.
- [ ] Las fechas del diagrama están marcadas como referencia.
