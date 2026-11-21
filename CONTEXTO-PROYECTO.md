# Contexto del proyecto · Monitor sísmico · Hackathon UNAL Manizales 2026

Archivo para subir como conocimiento de un Proyecto en Claude Desktop (o pegar como primer mensaje en otra IA). Describe el concurso, el producto que ya existe en este repo, lo que vamos a agregar este fin de semana, quién hace qué y las reglas de trabajo.

Repo: https://github.com/jctrejosi/mapa-sismo (rama base `master`). Las decisiones marcadas como *propuesta* no están confirmadas por el equipo.

## 1. El concurso
- Hackathon UNAL Manizales 2026, Reto 5 (vertical 5: Datos, alerta y coordinación). Pregunta del reto: ¿cómo convertir información dispersa en decisiones confiables y oportunas? Escenario: recuperación después de un terremoto en el Eje Cafetero.
- Fechas: viernes 20 y sábado 21 de noviembre de 2026. Mentoría 1: viernes 7:00 p. m. Mentoría 2: sábado 10:30 a. m. Pitch de selección: sábado 2:00–3:30 p. m. Pitch final: 4:00–5:00 p. m. Premiación: 5:15 p. m. ($8.000.000, $5.000.000 y $2.000.000).
- Fuente: https://hackathonunalmanizales.insforge.site/ (rúbrica en la sección 6.3 de las Bases, BAS-HACK-UNAL-2026 v1.2).

## 2. Qué evalúa el jurado (100 puntos)
Seis componentes; el pitch debe cubrirlos todos. Escala: excelente 100 %, sólido 75 %, parcial 50 %, incipiente 25 %, no evidenciado 0 %.

| # | Componente | Pts | Pregunta guía oficial | Nuestra respuesta |
| --- | --- | --- | --- | --- |
| 1 | Problema + vertical | 20 | ¿Qué necesidad concreta existe? | Tras un sismo cae la red de datos y los reportes de daño llegan tarde, dispersos o no llegan; quien coordina no puede decidir a tiempo. Dos cifras con fuente (pendiente) |
| 2 | Prototipo | 25 | ¿Cómo funciona la propuesta? | Demo en vivo: un mismo reporte de daño entra por tres canales (app iOS sin conexión, SMS y voz) y aparece en el mapa y el panel |
| 3 | Conocimiento | 15 | ¿Qué ciencia, patentes o TIC utiliza? | Cola offline con sincronización idempotente, reconocimiento de voz, mensajería SMS, estándares abiertos; deduplicación con señales explicables y KPI medido (`VERIFICACION.md`); estudio de patentabilidad (sección 4, Felipe) |
| 4 | Plan 30–90 días | 15 | ¿Cómo se convierte en piloto? | Tres fases con hito y métrica (sección 10); piloto con una UGR o un PMU |
| 5 | Viabilidad + aliados | 15 | ¿Qué requiere y quién podría apoyar? | Costos bajos (ya hay despliegue con Docker y tope diario de gasto de IA), riesgos con mitigación, aliados por tipo |
| 6 | Impactos | 10 | ¿Qué cambia y cómo medirlo? | Reportes que llegan sin datos móviles, tiempo desde el envío hasta verse en el mapa, reportes por voz completados sin ayuda. Varios indicadores ya se calculan en vivo en `GET /api/metricas`; las metas del piloto están por medir (regla 6) |

> Desarrollo de los seis componentes, con evidencia y límites: `docs/componentes/`.

## 3. El producto

### 3.1 Qué ya existe (verificado en el repo)
- **Backend** NestJS + Drizzle sobre Postgres 16 (`backend/`). Tablas: sectores, contactos, necesidades, ofrecimientos, mascotas, centros de acopio, noticias, viviendas, reportes de daños, puntos de apoyo, eventos, voluntarios, visitas, auditoría y clics.
- **Tiempo real**: SSE en `GET /api/events` (`backend/src/events/events.module.ts`); cada creación relevante emite un evento.
- **Notificaciones por WhatsApp** (`backend/src/common/whatsapp.ts`, WhatsApp Business Cloud API): confirma cada reporte con su radicado/PIN. Sin credenciales se omite sin romper nada.
- **Bot Sísmico** (`bot/`, FastAPI + DeepSeek): `POST /chat` con las herramientas `realizar_reporte` y `buscar_ayuda`. Tope diario de gasto por API key (`LLM_DAILY_BUDGET_USD`).
- **Clasificador de reportes** (`ia-service/`, DeepSeek): normaliza el tipo de necesidad.
- **Deduplicación de reportes** (`backend/src/duplicados/`): puntaje con señales explicables (teléfono, tipo, zona, trigramas de texto, números/dirección) y umbral configurable; el reporte queda marcado para que el operador confirme o descarte. KPI medido sobre conjunto sintético en `VERIFICACION.md` §4.
- **Verificación de fotos** (`backend/src/imagenes/`): huella sha256 (foto repetida), metadatos de IA (IPTC/C2PA) y coherencia con un modelo de visión. Solo deja marcas: nunca bloquea ni borra un reporte.
- **Privacidad (Ley 1581)** (`backend/src/common/privacidad.ts`): enmascara los teléfonos de quienes reportan en toda respuesta GET pública y en el SSE; con `x-admin-password` el panel ve el dato completo.
- **Métricas en vivo** (`backend/src/metricas/`): `GET /api/metricas` calcula desde la base reportes, duplicados, fotos, atención y seguimiento; solo expone agregados.
- **Voz→texto** (`backend/src/voz/`): `POST /api/voz/transcribir` con Groq y respaldo local (Paimon); el bot ya acepta voz, con respuesta hablada.
- **Nodo ESP32** (`esp32/`): AP WiFi `sismico` con DNS cautivo, cola persistente en LittleFS, WebSocket, caché de reportes y puente HTTP/MQTT al backend. Prototipo compilado (RAM 18,8 %, flash 90,4 %).
- **SOS por BLE** (`interfaz web movile/src/services/`): servicio GATT propio para difundir alertas entre teléfonos cercanos, con simulador y plugin nativo.
- **Tres interfaces React 19 + Vite + Tailwind v4**: `interfaz web/` (pública), `interfaz web admin/` (panel) e `interfaz web movile/` (app Capacitor para Android e iOS; es una copia de la web con el bundle dentro de la app).
- **Despliegue**: Docker Compose, Caddy como borde, Cloudflare delante (`deploy/`, `docker-compose.yml`), orquestador local `dev.js`.

### 3.2 Qué falta o está a medias (por eso este plan)
- **Sin conexión**: la app abre sin red porque lleva el bundle, pero los datos y los envíos requieren la API. No hay service worker, ni cola local, ni identificador de cliente para evitar duplicados al reintentar.
- **SMS**: no hay envío ni recepción.
- **Voz en el flujo de reporte**: la transcripción y el bot por voz ya existen (`backend/src/voz/`, `bot/`); falta integrar el dictado y la respuesta hablada al formulario de reporte dentro de la app.
- **iOS**: el proyecto `ios/` se generó en Linux y nunca se compiló en Mac (lo dice el README móvil). Falta el primer build, la firma y probar en dispositivo.
- **Puntaje de confiabilidad**: hay deduplicación heurística, pero no un puntaje de confiabilidad de la fuente ni fusión automática.
- **Patentes**: no hay estudio ni documentación.
- **Pruebas automáticas**: hay 31 pruebas en lo crítico (duplicados, fotos, privacidad, respuestas SÍ/NO), pero no hay cobertura amplia ni pruebas de extremo a extremo.

### 3.3 Qué agregamos
Un mismo flujo, "reportar un daño aunque no haya internet", por cuatro vías que terminan en la misma tabla y el mismo mapa:
1. **App iOS** con cola local: se reporta sin red y se sincroniza al volver. (Alejandro, con la cola de Juan Carlos)
2. **Offline**: cola persistente, idempotencia y datos en caché. (Juan Carlos)
3. **SMS**: reportar y recibir confirmación por mensaje de texto, que funciona con cobertura GSM sin datos. (Alvaro)
4. **Voz**: dictar el reporte al bot y oír la respuesta. (Miguel)
5. **Patentes**: estudio de patentabilidad y de alternativas de protección. (Felipe)

Demo de 3 minutos (propuesta): sin datos móviles se crea un reporte desde la app (queda en cola) → llega otro por SMS → se dicta un tercero por voz → se activan los datos → los tres aparecen en el mapa y el panel, con confirmación al reportante.

> Nota de estado: la deduplicación, la verificación de fotos, la privacidad, las métricas en vivo y la transcripción de voz **ya están integradas**. No forman parte del trabajo del fin de semana; sí forman parte de la demo y del pitch.

### 3.4 Fuera de alcance este fin de semana
Puntaje de confiabilidad de la fuente, PostGIS, celdas H3, alertas CAP y correlación con USGS. La **deduplicación heurística ya está implementada** (ver §3.1); lo que falta es el puntaje de confiabilidad y la fusión automática. Todo lo demás queda como fase posterior en el plan de 30–90 días; no se promete en el pitch como hecho.

## 4. Equipo y frentes
| Persona | Frente | Dónde trabaja | Rama (propuesta) |
| --- | --- | --- | --- |
| Alvaro Nieto | SMS (envío, recepción, confirmaciones) | `backend/src/sms/`, `backend/src/common/sms.ts` | `feat/sms-*` |
| Alejandro Rodríguez | App iOS y textos del pitch | `interfaz web movile/ios/`, `capacitor.config.ts`, `docs/` | `Alejandro` |
| Felipe Grisales López | Patentes | `docs/patentes/` | `docs/patentes-*` |
| Miguel Betancouth | Voz | `bot/app/`, `interfaz web movile/src/voice/`, `ChatbotWidget.tsx` | `feat/voz-*` |
| Juan Carlos | Offline | `interfaz web movile/src/api/`, `store.ts`, migración en `backend/src/db/` | `feat/offline-*` |

Notas:
- Los cambios de voz y offline se hacen **primero en `interfaz web movile/`**, porque es lo que corre en iOS. La web pública queda para después (*propuesta*; evita triplicar el trabajo).
- Alejandro es dueño de `package.json` y `capacitor.config.ts` de la app móvil. Quien necesite un plugin nativo lo pide o hace un commit pequeño que solo toque esa línea.
- **Sin dueño aún**: las diapositivas y el pitch. *Propuesta*: Alejandro redacta los textos de los seis componentes y Felipe aporta el componente 3 (Conocimiento) con su estudio.

## 5. Dependencias y piezas falsas
| Quién | Necesita de | Mientras llega, usa |
| --- | --- | --- |
| Alvaro | Endpoint de creación de reportes de daño (ya existe) | Llamarlo directo; el SMS es solo un canal nuevo de entrada |
| Alvaro | Proveedor de SMS | Un envío simulado que escribe en el log, con la misma firma |
| Alejandro | Cola offline de Juan Carlos y voz de Miguel | Compilar y firmar la app tal cual; los permisos de micrófono se agregan en cuanto Miguel confirme su enfoque |
| Juan Carlos | Migración de `client_id` en la tabla de reportes | Cola funcionando contra el endpoint actual y duplicados tolerados hasta que llegue |
| Miguel | App iOS corriendo en el simulador | Probar primero en el navegador y en Safari |
| Felipe | Descripción técnica de cada frente | Entrevistar a cada dueño 15 minutos; revisar el código en el repo |

El único momento en que todos dependen de todos es C2 (integración). Un cambio silencioso en un contrato de la sección 6 es la causa más probable de un C2 fallido.

## 6. Contratos entre frentes (v0.1, propuesta)
**Identificador de cliente (Juan Carlos, usado por Alvaro).** Los reportes de daño aceptan un `client_id` (UUID v4 generado en el dispositivo o derivado del id del SMS). Mismo `client_id` repetido = mismo reporte: responde con el existente y no crea otro. Requiere una columna `client_id` única y anulable en `reportes_danos` y su migración con Drizzle.

**Cola offline (Juan Carlos).** Persistente (IndexedDB), un elemento por reporte con `client_id`, `creado_en_cliente` en ISO 8601 UTC y estado `pendiente | enviado | error`. Reintento al volver la red, con espera creciente.

**SMS (Alvaro).** Entrada: un webhook `POST /api/sms/entrante` que normaliza el proveedor a `{ de, texto, recibido_en, id_mensaje }`. Formato de mensaje corto y simple, a definir con ejemplos (*propuesta*: una palabra clave, ubicación o dirección, nivel de daño). Salida: `sms.ts` con la misma forma que `whatsapp.ts` (`configurado()`, normalizar número, `enviar()`, `notificar...()`), que nunca bloquea el flujo. Variables de entorno nuevas, nunca versionadas: `SMS_PROVIDER`, `SMS_API_KEY`, `SMS_SENDER`. El `id_mensaje` sirve de `client_id` porque los proveedores reintentan los webhooks.

**Voz (Miguel).** `POST /chat` del bot no cambia. El navegador graba cada frase y la sube a `POST /api/voz/transcribir` (multipart, campo `audio`); el backend transcribe con Groq y, si falla, con Paimon local, sin exponer claves al cliente. El texto se envía a `/chat` y la respuesta se lee en voz alta en español de Colombia. Falta integrar dictado y lectura al formulario de reporte, y probarlo dentro del WebView de iOS; si no funciona, usar un plugin nativo de Capacitor.

**iOS (Alejandro).** Bundle ID `xyz.jcti.monitorsismico`, iOS 15 o superior, orígenes del WebView `capacitor://localhost` (iOS) y `https://localhost` (Android), ambos en `FRONTEND_ORIGIN`. `Info.plist` ya trae ubicación, cámara y fotos; faltan micrófono y reconocimiento de voz.

## 7. Reglas que Claude debe respetar al ayudar
1. Trabajar solo en la carpeta del dueño que pide ayuda; no tocar las de otros ni este archivo sin avisar.
2. Respetar los contratos de la sección 6; si algo falta, proponer el cambio en vez de inventar campos.
3. Una rama por tarea, commits pequeños, nunca directo a `master`.
4. Cero datos personales reales en código, ejemplos, pruebas o prompts. Los datos de prueba se inventan y se declaran. Para SMS, probar solo con números del propio equipo y nunca versionarlos.
5. Ningún secreto en el repo (tokens de SMS, WhatsApp, DeepSeek, Cloudinary): van en `.env`, que no se versiona.
6. No afirmar métricas que no se hayan medido; declarar el origen de cada número.
7. La app debe seguir funcionando sin IA externa; el LLM es opcional.
8. Código simple, con pruebas en lo crítico: idempotencia, cola offline, parseo de SMS. No inventar librerías ni funciones: verificar que existen.
9. Si hay dos formas de hacerlo, elegir la más simple que cumpla antes del siguiente punto de control.
10. Aviso de privacidad: `reportes_danos` ya guarda nombre, teléfono y cédula de quien reporta, y el canal SMS depende del número de teléfono. Para la demo se usan solo datos inventados, y hay que mostrar el tratamiento de datos (Ley 1581 de 2012) en el pitch.

## 8. Puntos de control (el código se congela el sábado 1:00 p. m.)
| Punto | Cuándo | Qué debe estar |
| --- | --- | --- |
| C1 | vie 7:00 p. m. (Mentoría 1) | Cada frente tiene decisión técnica y un esqueleto que corre (ver sección 9) |
| C2 | vie ~11:00 p. m. | Un reporte por cada canal llega a la tabla y se ve en el mapa, aunque sea en versión mínima |
| C3 | sáb ~8:30 a. m. | Offline y SMS robustos (sin duplicados al reintentar); voz con respuesta hablada; app corriendo en un iPhone propio |
| C4 | sáb 10:30 a. m. (Mentoría 2) | Los seis componentes cubiertos en el pitch; estudio de patentes entregado |
| C5 | sáb 1:00 p. m. | `master` congelado; la demo ya se ensayó completa |

## 9. Plan por persona
**Alvaro · SMS**
- C1: elegir proveedor de SMS (verificar cobertura en Colombia, costo y soporte de webhooks); `sms.ts` con envío simulado; ruta del webhook que solo registra el mensaje.
- C2: el SMS entrante crea un reporte de daño y responde con el radicado.
- C3: idempotencia por `id_mensaje`, mensajes mal formados con respuesta de ayuda, pruebas del parser.
- C4: cifras de costo por mensaje y límites del proveedor para viabilidad.

**Alejandro · App iOS y pitch**
- C1: primer build en Xcode (`npm run ios`), firma con el Team propio, app abierta en el simulador. Corregir la entrada duplicada de `@capacitor/ios` en `package.json`.
- C2: permisos de micrófono y voz en `Info.plist` según lo que necesite Miguel; confirmar que la cola de Juan Carlos funciona dentro del WebView de iOS.
- C3: app en un iPhone físico, orientación y zona segura revisadas, CORS de `capacitor://localhost` comprobado.
- C4: textos de los seis componentes en `docs/` y guion de la demo de 3 minutos.

**Felipe · Patentes**
- C1: plan de búsqueda de estado del arte y lista de 3 o 4 aspectos candidatos (por ejemplo, la cola offline con SMS como respaldo, o el reporte por voz hacia un registro estructurado).
- C2: matriz de antecedentes en Google Patents, Espacenet y la base de la SIC, con el resultado de cada búsqueda.
- C3: descripción técnica de lo que sí parece novedoso, redactada con apoyo de cada dueño.
- C4: conclusión honesta. La Decisión 486 de la CAN excluye los programas de computador "como tales" (verificar el alcance con los asesores), así que hay que valorar también el registro de software ante la Dirección Nacional de Derecho de Autor y la protección como secreto empresarial.

**Miguel · Voz**
- C1: prueba rápida del reconocimiento de voz en español dentro del WebView de iOS y en el navegador; elegir enfoque (API web o plugin nativo).
- C2: botón de micrófono en `ChatbotWidget.tsx` que dicta y envía a `/chat`.
- C3: respuesta leída en voz alta, manejo de errores (sin permiso, sin voz detectada), tope diario del bot respetado.
- C4: medir con un guion de frases de prueba cuántas se reconocen bien, y declarar el origen de la cifra.

**Juan Carlos · Offline**
- C1: diseño de la cola (qué se guarda, cuándo se reintenta) y la migración de `client_id`.
- C2: reporte de daño creado sin red que queda en cola y se envía al volver la conexión.
- C3: sin duplicados al reintentar, indicador visible de "pendiente de enviar", reconexión del SSE, caché de la última lista.
- C4: prueba reproducible (modo avión, enviar, reconectar) con resultado medido.

Mensaje de arranque para pegar en una sesión, después de cargar este archivo: "Soy [nombre], frente [frente]. Mi carpeta es [carpeta]. Lee el contexto y los contratos de la sección 6. Tarea: [la del punto de control actual]. No toques otras carpetas; si un contrato debe cambiar, dímelo antes."

## 10. Plan 30–90 días (componente 4)

> Punto de partida real: ya existen deduplicación con KPI medido, verificación de fotos, privacidad, métricas en vivo y transcripción de voz. La fase 1 se concentra en **offline, SMS, voz en el flujo, iOS y pruebas**, no en lo que ya está. Detalle en `docs/componentes/04-plan-30-90-dias.md`.

| Fase | Plazo | Hito | Métrica de validación (por medir) |
| --- | --- | --- | --- |
| 1. Endurecer | días 1–30 | Offline, SMS y voz en el flujo de reporte con pruebas; app iOS en TestFlight | Reportes sincronizados sin duplicados en un guion de pruebas fijo |
| 2. Piloto controlado | días 31–60 | Prueba con una UGR o un PMU en un simulacro | Tiempo desde el envío hasta verse en el mapa; reportes completados sin repreguntar |
| 3. Ampliar | días 61–90 | Puntaje de confiabilidad sobre la deduplicación existente, PostGIS y alertas CAP | Falsos y duplicados detectados sobre un conjunto sintético etiquetado |

## 11. Riesgos y decisiones abiertas
- **SMS**: el proveedor, su costo y el soporte de webhooks aún no están elegidos; es la mayor incertidumbre de C1.
- **Voz en iOS**: el reconocimiento de voz puede no funcionar igual dentro del WebView; por eso Miguel lo prueba primero.
- **Primer build en Mac**: nunca se hizo; puede traer errores de firma o de paquetes y consumir tiempo de C1.
- **Privacidad**: los datos de quien reporta y el número del SMS son datos personales; hay que mostrar cómo se tratan.
- **Patentes**: puede que lo único protegible no sea patentable; el entregable de Felipe es una conclusión fundada, no una promesa.
- **Código duplicado**: web y móvil son copias; un arreglo en una no llega a la otra.
- **Alcance**: tres canales nuevos en un día es ambicioso; si algo no llega, se muestra el canal que funciona y se declara el resto como plan.
