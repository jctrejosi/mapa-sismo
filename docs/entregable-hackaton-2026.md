# Monitor sísmico — Entregable del proyecto

> **Hackathon UNAL Manizales 2026 · Reto 5 · Datos, alerta y coordinación**
> Escenario: recuperación después de un terremoto en el Eje Cafetero.
> Equipo: Alvaro Nieto · Alejandro Rodríguez · Felipe Grisales López · Miguel Betancouth · Juan Carlos.
> Versión 1.0 (borrador para revisión del equipo) · 21 de noviembre de 2026.

---

## Resumen ejecutivo

Después de un sismo, la red de datos se satura o cae y los reportes de daño llegan tarde, dispersos y por canales que nadie consolida; quien coordina la respuesta decide con un mapa incompleto.

**Monitor sísmico** convierte esos reportes —aunque lleguen sin internet, por SMS o por voz— en una sola tabla y un solo mapa en tiempo real. Sobre esa base, detecta reportes duplicados con señales explicables, verifica fotos, protege los datos personales (Ley 1581 de 2012) y calcula métricas de atención en vivo, dejando siempre la decisión final en manos de un operador humano de la UGR o el PMU.

La propuesta no compite con la línea de emergencias 123: complementa la **evaluación de daños** que necesita quien coordina para priorizar visitas y recursos.

---

## Ficha del proyecto

| Campo | Valor |
|---|---|
| Producto | Monitor sísmico |
| Vertical | 5 · Datos, alerta y coordinación |
| Pregunta del reto | ¿Cómo convertir información dispersa en decisiones confiables y oportunas? |
| Usuario primario | Operador de la UGR municipal o del PMU |
| Canales de entrada | App sin conexión · SMS · voz |
| Stack | NestJS + Drizzle + Postgres 16 · React 19 + Vite + Capacitor · FastAPI (bot e IA) |
| Despliegue | Docker Compose + Caddy + Cloudflare |
| Estado | Prototipo funcional; offline, SMS e iOS en plan de 90 días |

---

## 1. Problema y vertical (20 pts)

### 1.1 Necesidad concreta

El problema no es "falta una app". Son tres fallas encadenadas que se refuerzan entre sí:

| # | Falla | Consecuencia para quien coordina |
|---|---|---|
| 1 | **Canal único (datos móviles)**: el reporte asume internet, que tras un sismo se satura o cae | Solo llega la información de quien tiene señal, y tarde |
| 2 | **Información dispersa**: daños por WhatsApp, llamadas a la emisora, redes sociales, papel | Nadie tiene la lista completa; el mapa se arma con lo que se alcanzó a copiar |
| 3 | **Sin consolidación ni trazabilidad**: no hay identificador, estado ni responsable por reporte | Se envía ayuda al mismo sitio dos veces y se dejan zonas sin visitar |

**Pertenencia a la vertical:** la pregunta del reto es literalmente el problema. El producto es el paso de *información dispersa* a *decisión oportuna*.

### 1.2 Anclaje local

El Eje Cafetero ya vivió un sismo destructor (Quindío, 1999) y Manizales está en zona de amenaza sísmica alta. Estas referencias se citan **solo con fuente oficial verificada** (SGC/UNGRD); sin fuente, se sustituyen por un caso concreto o una entrevista.

### 1.3 Beneficiarios

| Nivel | Quién | Qué recibe |
|---|---|---|
| Primario | Operador de la UGR/PMU | Mapa consolidado, confiable y a tiempo |
| Secundario | Familia afectada, sin datos o sin alfabetización digital | Su reporte llega y puede consultar el estado |
| Terciario | Defensa Civil, Cruz Roja, bomberos, voluntarios | Dónde ir sin repetir visitas |
| Cuarto | Universidad, SGC, UNGRD | Datos agregados para evaluar la respuesta |

### 1.4 Evidencia del problema

El propio producto documenta su forma: reportes de daño estructurados (`tipo_inmueble`, `direccion`, `nivel_percibido`, `estado`), 10 categorías de necesidad y una dispersión **medida, no supuesta**: sobre un conjunto sintético etiquetado, la gente reporta el mismo daño varias veces (ver componente 3).

---

## 2. Prototipo de la solución (25 pts)

### 2.1 La propuesta

Un mismo reporte de daño entra por tres canales —app sin conexión, SMS y voz— termina en la misma tabla y aparece en el mismo mapa en vivo para quien coordina.

```mermaid
graph TD
    A["Teléfono sin datos · app Android"] -->|"HTTP al volver la red"| B["API NestJS · /api"]
    C["Teléfono con GSM · SMS"] -->|"webhook"| B
    D["Persona que habla · voz"] -->|"audio"| E["/api/voz/transcribir"]
    E -->|"texto"| F["Bot Anay · /chat"]
    F --> B
    G["Nodo ESP32 · WiFi sismico"] -->|"cola LittleFS"| B
    B --> H[("Postgres 16")]
    H --> I["SSE /api/events"]
    I --> J["Mapa público"]
    I --> K["Panel de la UGR"]
    B --> L["WhatsApp · radicado y estado"]
```

### 2.2 Lo que ya funciona

- Backend NestJS + Postgres 16, 31 módulos, migraciones automáticas y SSE en vivo (`GET /api/events`).
- Mapa público, panel administrativo y app Android (Capacitor) con geolocalización, cámara y fotos comprimidas.
- Radicado/PIN, confirmación por WhatsApp y seguimiento con respuesta SÍ/NO.
- Bot Anay por chat y voz (`POST /chat`) y clasificación del tipo de necesidad (`POST /clasificar`).
- **Deduplicación** con puntaje explicable y botón "No es duplicado".
- **Verificación de fotos** (sha256, metadatos de IA, coherencia con visión).
- **Privacidad Ley 1581**: teléfonos enmascarados en toda respuesta pública y en el SSE.
- **Métricas en vivo** (`GET /api/metricas`).
- **Voz→texto** con respaldo local (`POST /api/voz/transcribir`).
- **Nodo ESP32** (AP WiFi `sismico`, cola en LittleFS, puente HTTP/MQTT) y **SOS por BLE** entre teléfonos.

### 2.3 Lo que está en plan (no se demuestra como hecho)

Cola offline persistente, canal SMS, build iOS firmado y PostGIS/H3/CAP/USGS.

### 2.4 Demo de 3 minutos

| Tiempo | Acción |
|---|---|
| 0:00–0:20 | Mapa en pantalla grande: "quien coordina necesita ver dónde hay daños, pero la red falla" |
| 0:20–0:50 | Modo avión; reporte desde la app (queda en cola) |
| 0:50–1:20 | Reporte por SMS |
| 1:20–1:50 | Reporte dictado por voz |
| 1:50–2:20 | Se reactivan los datos; los tres aparecen en el mapa, sin duplicados |
| 2:20–2:40 | Panel: duplicado marcado con motivos, teléfonos ocultos, métricas en vivo |
| 2:40–3:00 | Cierre: "en 90 días, piloto con una UGR" |

Si una pieza no funciona el sábado, se declara como fase siguiente; no se simula en vivo algo que no existe.

---

## 3. Conocimiento utilizado (15 pts)

### 3.1 Métodos, por problema que resuelven

| Problema | Método | Por qué |
|---|---|---|
| Enviar sin red y no duplicar | Cola persistente + idempotencia por `client_id` (UUID v4) | Reintentar es obligatorio; sin clave idempotente, cada reintento infla el mapa |
| Decidir si dos reportes son el mismo | Puntaje ponderado con señales explicables (umbral 0,6) | Es auditable: el operador ve *por qué* se marcó |
| Comparar direcciones | Comparación como secuencia ("Calle 48 # 52-10" ≠ "Calle 48 # 10-85") | La nomenclatura colombiana es posicional |
| Verificar fotos | SHA-256 + metadatos IPTC/C2PA + modelo de visión | Tres señales independientes, dos sin internet |
| Dictar un reporte | STT híbrido: nube (Groq) + respaldo local (Paimon) | Degradación elegante sin nube |
| Clasificar la ayuda | LLM con lista cerrada de 10 categorías | Reduce la dispersión que rompe un tablero |
| Controlar el costo de la IA | Tope diario por API key (`LLM_DAILY_BUDGET_USD`, 0.20 USD por defecto) | La IA es opcional, no un punto único de falla |

### 3.2 Señales del puntaje de duplicados

| Señal | Peso |
|---|---|
| Mismo teléfono | +0,35 |
| Mismo tipo | +0,20 |
| Misma zona (≤150 m; <400 m) | +0,25 / +0,15 |
| Descripción parecida (trigramas) | hasta +0,30 |
| Mismos números/dirección | +0,20 |
| Números distintos | −0,30 |

Desde 0,6 se marca como posible duplicado; la decisión final es del operador.

### 3.3 Evidencia medida

Sobre un conjunto **sintético etiquetado** (300 situaciones, semilla fija, barrios de Manizales, validado con 3 semillas):

| Escenario | Precisión | Exhaustividad |
|---|---|---|
| Con dirección | **99,5 – 100 %** | **93,3 – 96,3 %** |
| Mitad sin dirección | 72,6 – 74,4 % | 68,3 – 69,9 % |
| Sin dirección | 56,0 – 59,5 % | 69,3 – 71,1 % |

Costo: ~13 ms por reporte contra 500 candidatos. 31 pruebas automáticas en lo crítico.

### 3.4 Estándares abiertos

HTTP/1.1 · JSON (RFC 8259) · SSE · UUID v4 (RFC 4122) · ISO 8601 · SHA-256 (FIPS 180-4) · IPTC/C2PA · MQTT (OASIS) · BLE GATT · SMS (3GPP TS 23.040) · CAP 1.2 (planificado).

### 3.5 Propiedad intelectual (conclusión honesta)

En la CAN el software "como tal" no es patentable (Decisión 486, artículo 15). Las vías reales son: **derecho de autor** (DNDA), **secreto empresarial** del método de puntaje, **marca** y **publicación defensiva**. La búsqueda de estado del arte se documenta en Google Patents, Espacenet, WIPO Patentscope y la SIC.

---

## 4. Plan 30–90 días (15 pts)

```mermaid
gantt
    title Plan 30–90 días (fechas de referencia)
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

**Hito:** un reporte sin red se sincroniza sin duplicados y entra otro por SMS; la app corre en TestFlight.
**Validación:** guion fijo — modo avión → 10 reportes con 3 reintentos → reconectar → 10 filas, 0 duplicados.
**Responsables:** Juan Carlos (offline), Alvaro (SMS), Miguel (voz), Alejandro (iOS), Felipe (patentes).

### Fase 2 · Piloto controlado (días 31–60)

**Hito:** una UGR o un PMU completa un simulacro de evaluación de daños con el sistema.
**Validación:** tiempo hasta el mapa, reportes sin datos, reportes sin repreguntar, duplicados marcados vs. confirmados.
**Criterio de salida:** el operador prioriza 3 zonas con el tablero y declara que lo usaría otra vez.

### Fase 3 · Ampliar (días 61–90)

**Hito:** puntaje de confiabilidad, PostGIS y alertas CAP 1.2.
**Validación:** detección de falsos y duplicados > 90 % sobre conjunto sintético etiquetado.

**Gobernanza:** una rama por tarea, revisión semanal de 30 minutos, contratos entre frentes congelados al final de la semana 1, y un acta de una página por fase (hito, evidencia, desviación, decisión).

---

## 5. Viabilidad y aliados (15 pts)

### 5.1 Factibilidad técnica

Ya está montado: Docker Compose (servicios `db`, `backend`, `web`, `admin`), Caddy como borde y Cloudflare delante, dominios públicos. No se construye desde cero; se añaden dos canales y se endurece lo existente. Seguridad ya implementada: puertos no publicados al host, secretos vía `.env`, claves de IA administradas desde el panel, presupuesto persistente y healthchecks.

### 5.2 Factibilidad operativa

Un operador usa el panel con un manual de 2 páginas; si cae el backend, los reportes quedan en la cola local; si no hay IA, el reporte se guarda igual; el gasto se controla con tope diario.

### 5.3 Modelo de costos (por unidad)

| Rubro | Unidad | Nota |
|---|---|---|
| Servidor, dominio, TLS, CDN | fijos mensuales/anuales | Ya en operación |
| SMS (entrada y salida) | por mensaje | Variable más sensible; cotizar a 2 proveedores |
| WhatsApp Business | por conversación | Integrado; sin credenciales se omite |
| STT (voz) | por minuto | Respaldo local reduce costo |
| LLM | por token, con tope | La app funciona sin LLM |
| Operación | por hora/mes | Soporte y monitoreo en el piloto |

### 5.4 Riesgos principales

| Riesgo | Mitigación | Dueño |
|---|---|---|
| Proveedor SMS sin webhooks/caro | Evaluar 2 en la semana 1; envío simulado mientras | Alvaro |
| Build iOS falla | Android como canal principal; iOS en fase 2 | Alejandro |
| Voz no funciona en WebView | Probar en navegador; plugin nativo | Miguel |
| Exposición de datos personales | Enmascarado global ya activo; datos inventados | Alvaro/Juan Carlos |
| El operador no adopta el tablero | Piloto con su propio ejercicio y métricas de uso | Alejandro |

### 5.5 Aliados

| Tipo | Candidatos | Petición concreta |
|---|---|---|
| Usuario/validador | UGR de Manizales, PMU de Caldas, UNGRD | Un simulacro y retroalimentación |
| Académico | UNAL Manizales, U. de Caldas, SGC | Revisión metodológica y datos |
| Canal | Operadores móviles, agregadores SMS, Meta | Plan de prueba y cotización |
| Infraestructura | Cloudflare, proveedor VPS | Créditos o plan de bajo costo |
| Socorro/comunidad | Cruz Roja Caldas, Defensa Civil, Bomberos, JAC | Uso en simulacro y difusión |
| Financiación | Premio, MinTIC/MinCiencias, universidad | Sostenimiento 6–12 meses |
| Datos | OpenStreetMap, DANE, USGS | Cartografía y denominadores |

**Cumplimiento:** Ley 1581 de 2012 (aviso de privacidad, datos mínimos, teléfonos enmascarados), Ley 1523 de 2012 (gestión del riesgo), decisión humana sobre cada reporte y declaración de que la app no reemplaza al 123.

---

## 6. Impactos esperados (10 pts)

### 6.1 Cadena de impacto

```mermaid
graph TD
    A["Salida · reportes consolidados por tres canales"] --> B["El operador ve el mapa completo antes"]
    A --> C["Menos duplicados y menos zonas sin visitar"]
    B --> D["Mejor asignación de visitas y recursos"]
    C --> D
    D --> E["Respuesta más oportuna a la población afectada"]
```

**No medimos vidas salvadas.** Medimos reportes que llegan, tiempo hasta el mapa, duplicados evitados y cobertura de la evaluación.

### 6.2 Indicadores en vivo (ya implementados)

`GET /api/metricas` calcula desde la base: reportes (totales y últimas 24 h), duplicados marcados y descartados, fotos verificadas/sospechosas/repetidas/generadas por IA, necesidades atendidas, **mediana de horas hasta la atención** y **hasta el primer voluntario**, y seguimiento por WhatsApp. Se muestra la pantalla en vivo, y se aclara que son datos de prueba.

### 6.3 Indicadores del piloto

| Indicador | Fórmula | Meta propuesta |
|---|---|---|
| Reportes sin datos móviles | en modo avión ÷ total | ≥ 30 % |
| Tiempo hasta el mapa | `t_mapa − t_envio` (mediana y p90) | mediana < 60 s con red |
| Duplicados evitados | marcados y confirmados ÷ reales | precisión ≥ 90 % con dirección |
| Reportes sin repreguntar | completos ÷ recibidos | ≥ 80 % |
| Reportes por voz a la primera | válidos ÷ intentos | ≥ 70 % `[ajustar]` |
| Tasa de entrega SMS | confirmados ÷ enviados | ≥ 95 % |
| Cobertura de evaluación | sectores con reporte ÷ total | aumento vs. línea base |
| Adopción del operador | acciones/día | uso sostenido en el simulacro |

### 6.4 Magnitud y alineación

La magnitud se calcula con variables del piloto (nunca con supuestos) y se presenta en tres escenarios: conservador, base y optimista (este último solo con acuerdos reales). El proyecto se alinea al **Marco de Sendai 2015–2030** (meta D), la **Ley 1523 de 2012** y los **ODS 11 y 13**.

---

## Anexo A · Privacidad y tratamiento de datos

- `reportes_danos` guarda nombre, teléfono y cédula de quien reporta; el canal SMS depende del número de teléfono.
- En toda respuesta **GET pública** y en el **SSE** los teléfonos de quienes reportan quedan enmascarados (`*** *** **67`); el panel con `x-admin-password` ve el dato completo.
- En la demo y el piloto se usan **solo datos inventados**, declarados en voz alta.
- Las fotos pueden enviarse a un servicio de visión y el audio a transcripción en la nube; se declara en la política de datos y se ofrece alternativa local.
- Tratamiento conforme a la **Ley 1581 de 2012**; aviso de privacidad visible en la app.

---

## Anexo B · Guion de la demo (3 minutos)

Preparación: app instalada, panel en pantalla grande, modo avión a la mano, video de respaldo de 60 s y capturas impresas.

1. Mapa con reportes: "quien coordina necesita ver dónde hay daños, pero la red falla."
2. Modo avión + reporte desde la app: "el reporte queda en el teléfono y se envía al volver la señal."
3. Reporte por SMS: "con solo cobertura de llamadas y mensajes también se puede reportar."
4. Reporte dictado por voz: "y si no puedes escribir, hablas."
5. Se reactivan los datos: "al volver la conexión, todo se sincroniza sin duplicados."
6. Panel: duplicado marcado, teléfonos ocultos, métricas en vivo.
7. Cierre: "prueba de concepto; en 90 días, piloto con una UGR."

---

## Anexo C · Equipo y frentes

| Persona | Frente |
|---|---|
| Alvaro Nieto | SMS (envío, recepción, confirmaciones) |
| Alejandro Rodríguez | App iOS y textos del pitch |
| Felipe Grisales López | Patentes y propiedad intelectual |
| Miguel Betancouth | Voz |
| Juan Carlos | Offline e idempotencia |

---

## Referencias y cifras por verificar

Las cifras históricas (sismo del Quindío 1999, amenaza sísmica de Manizales, Armero 1985 y congestión de redes tras desastres) deben citarse con fuente oficial (**SGC, UNGRD, ITU, GSMA**). Ningún número de este documento debe afirmarse sin esa fuente. Las metas del piloto (`≥ 30 %`, `≥ 80 %`, `≥ 95 %`) son propuestas y se ajustan con la línea base del simulacro.
