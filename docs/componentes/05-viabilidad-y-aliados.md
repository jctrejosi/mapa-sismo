# Componente 5 · Viabilidad y aliados (15 pts)

> Contexto independiente para la diapositiva 5 y las preguntas "¿es sostenible?".
> Proyecto: **Monitor sísmico** (`mapa-sismo`).
> Regla: los costos se presentan como **modelo con variables y cotización**; los riesgos, **con mitigación y dueño**.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿qué requiere y quién podría apoyar?
- **Peso:** 15 de 100.
- **Qué mira:** factibilidad técnica y operativa, riesgos, y **posibles padrinos y patrocinadores**.

No exige un plan financiero completo; exige demostrar que el equipo sabe qué falta y a quién pedírselo.

---

## 2. Factibilidad técnica: ya está montado

| Requisito | Estado actual | Evidencia |
|---|---|---|
| Backend y base de datos | En producción | NestJS + Drizzle + Postgres 16 (`backend/`) |
| Despliegue reproducible | Sí | `docker-compose.yml` (servicios `db`, `backend`, `web`, `admin`), VPS Debian 12 + Docker |
| Borde y TLS | Sí | Caddy en la red `shared_edge`, Cloudflare delante |
| Dominios públicos | Sí | `https://monitor-sismico.jcti.xyz` (web) y `https://monitor-sismico-admin.jcti.xyz` (panel) |
| Tiempo real | Sí | SSE `GET /api/events` |
| App Android | Sí | `interfaz web movile/`, APK en `apk/` |
| App iOS | Proyecto generado, **nunca compilado en Mac** | `interfaz web movile/ios/` |
| SMS | **No implementado**; proveedor por elegir | — |
| IA | Opcional, con tope de gasto y proveedores en cascada | `LLM_DAILY_BUDGET_USD`, `LLM_DAILY_TOKEN_LIMIT` |

**Conclusión técnica:** no hay que construir una plataforma desde cero; hay que **añadir dos canales y endurecer lo existente**. Eso reduce el riesgo de ejecución de forma significativa.

**Detalles de seguridad ya implementados:** ningún puerto se publica al host (todo entra por el edge); `postgres` con `POSTGRES_PASSWORD` obligatorio vía `.env`; claves de DeepSeek administradas desde el panel y guardadas en la BD; presupuesto de IA persistente en el volumen `monitor_bot_state`; healthchecks en `db`, `backend`, `web` y `admin`.

---

## 3. Factibilidad operativa: quién lo opera y cómo

| Pregunta | Respuesta propuesta |
|---|---|
| ¿Quién usa el sistema a diario? | Un operador de la UGR/PMU con el panel; los ciudadanos solo reportan |
| ¿Qué entrenamiento requiere? | Manual de 2 páginas + sesión de 30 minutos; el flujo es un formulario y un mapa |
| ¿Qué pasa si se cae el backend? | Los reportes siguen en la cola local y en el nodo ESP32; se sincronizan al volver |
| ¿Qué pasa si no hay IA? | El reporte se guarda igual; la clasificación y el bot son ayudas, no requisitos |
| ¿Quién da soporte? | El equipo, con horario acordado durante el piloto; escalamiento por WhatsApp interno |
| ¿Cómo se controla el gasto? | Tope diario por API key + monitoreo de consumo + presupuesto mensual fijo |
| ¿Cómo se respalda la información? | Postgres con volumen propio y respaldo periódico (`backups/`); datos exportables |

**Riesgo operativo principal:** el operador no adopta el tablero. Se mitiga con el piloto y con métricas de uso, no con más funciones.

---

## 4. Modelo de costos (estructura y variables)

No se publican precios inventados. La diapositiva muestra **qué se paga por unidad** y la fórmula; la cotización se completa antes del piloto.

| Rubro | Unidad | Fórmula | Nota |
|---|---|---|---|
| Servidor (VPS) | mes | 1 × tarifa | Ya existe; dimensionar para Postgres + 3 servicios |
| Dominio y TLS | año / mes | tarifa anual | TLS gestionado por Caddy/Cloudflare |
| CDN y protección | mes | plan gratuito o tarifa | Cloudflare delante del origen |
| SMS saliente | mensaje | nº mensajes × tarifa | **Variable más sensible**; cotizar a 2 proveedores |
| SMS entrante | mensaje | nº mensajes × tarifa | Verificar soporte de webhook |
| WhatsApp Business | conversación | nº conversaciones × tarifa | Ya integrado (Cloud API v21.0); sin credenciales se omite |
| STT (voz) | minuto | minutos × tarifa | Respaldo local reduce el costo |
| LLM (clasificación y bot) | tokens | consumo × tarifa, con tope (`LLM_DAILY_BUDGET_USD` por defecto 0.20) | La app funciona sin LLM |
| Operación | hora/mes | horas × tarifa | Soporte y monitoreo en el piloto |

**Ejemplo de lectura (sin cifras):** "1.000 reportes por SMS al mes cuestan **1.000 × tarifa del proveedor**; el piloto con 50 reportes cuesta **50 × tarifa**". Llevar la cotización real a la mentoría.

**Palancas de bajo costo ya presentes:** software abierto, Docker, Cloudflare, respaldo local de STT, LLM opcional con tope, proveedores de IA en cascada (groq → openrouter) y una sola base de datos para tres canales.

---

## 5. Matriz de riesgos

| # | Riesgo | Prob. | Impacto | Mitigación | Dueño |
|---|---|---|---|---|---|
| 1 | Proveedor SMS sin cobertura, sin webhook o caro | Media | Alto | Evaluar 2 proveedores en la semana 1; envío simulado con la misma firma | Alvaro |
| 2 | Primer build iOS falla (firma, paquetes) | Media | Medio | Android como canal principal; iOS en fase 2; reservar un día completo | Alejandro |
| 3 | Voz no funciona en el WebView de iOS | Media | Medio | Probar primero en navegador; plugin nativo como plan B | Miguel |
| 4 | Exposición de datos personales (Ley 1581) | Baja | Crítico | Enmascarado global ya implementado; aviso de privacidad; datos inventados; acuerdo con el aliado | Alvaro / Juan Carlos |
| 5 | El operador no adopta el tablero | Media | Alto | Piloto con usuarios reales, manual corto, métricas de uso, ajustes en 2 semanas | Alejandro |
| 6 | Dependencia de servicios gratuitos o de un proveedor | Media | Medio | Capas sustituibles: STT con respaldo local, LLM opcional, proveedores en cascada | Juan Carlos |
| 7 | Web y móvil son copias y divergen | Alta | Medio | Cambios primero en `interfaz web movile/`; paridad antes de cada release | Alejandro |
| 8 | Pérdida de la cola offline al cerrar la app | Baja | Alto | Escritura persistente y prueba de cierre forzado en el guion | Juan Carlos |
| 9 | Costo de IA se dispara | Baja | Medio | Tope diario por API key + monitoreo de consumo | Miguel |
| 10 | Se promete más de lo que hay en el pitch | Media | Alto | Regla "fase siguiente" y revisión del guion antes de congelar | Alejandro |

**Riesgo que puede matar el proyecto:** que el aliado no vea valor porque el tablero no se adapta a su forma de priorizar. Por eso el piloto es con **su** ejercicio, no con un escenario inventado.

---

## 6. Aliados: por tipo, con el pedido concreto

| Tipo | Candidatos | Qué se les pide | Estado |
|---|---|---|---|
| **Usuario / validador** | UGR de Manizales; PMU de Caldas; UNGRD | Un simulacro y retroalimentación del operador | Por contactar |
| **Académico** | Universidad Nacional sede Manizales; Universidad de Caldas; SGC | Revisión metodológica, datos de amenaza, estudiantes para el piloto | Por contactar |
| **Canal** | Operadores móviles en Colombia; agregadores SMS; Meta/WhatsApp Business | Plan de prueba, cotización y soporte de webhooks | Por evaluar |
| **Infraestructura** | Cloudflare; proveedor de VPS | Créditos o plan de bajo costo | En uso (planes actuales) |
| **Socorro y comunidad** | Cruz Roja seccional Caldas; Defensa Civil; Bomberos; JAC | Uso en simulacro y difusión del canal de reporte | Por contactar |
| **Financiación** | Premio del hackathon; convocatorias MinTIC/MinCiencias; cooperación universitaria | Sostenimiento de 6–12 meses | Por explorar |
| **Datos** | OpenStreetMap; DANE; USGS | Cartografía, denominadores y corroboración | OSM en uso; resto planificado |

**Cómo pedir:** una reunión de 30 minutos, un problema concreto, una demo de 3 minutos y una petición específica ("preste su sala para un simulacro de 2 horas"). Los padrinos responden a pedidos concretos, no a "apóyennos".

---

## 7. Cumplimiento y confianza (parte de la viabilidad)

- **Ley 1581 de 2012:** aviso de privacidad visible; finalidad declarada; datos mínimos; retención definida; teléfonos enmascarados en toda respuesta pública.
- **Ley 1523 de 2012:** el producto se alinea a la política nacional de gestión del riesgo.
- **Datos de la demo:** inventados y declarados en voz alta.
- **Proveedores externos:** declarar que las fotos pueden ir a un servicio de visión y el audio a transcripción en la nube; ofrecer la alternativa local.
- **Decisión humana:** el sistema marca y sugiere; **el operador decide**. Reduce riesgo legal y operativo.
- **No reemplaza al 123:** la app lo dice en pantalla.

---

## 8. Criterios para decir "no seguir" (honestidad que suma)

- El costo por reporte SMS supera lo que el aliado puede pagar y no hay patrocinador.
- Tras el piloto, el operador no vuelve a usar el tablero.
- No se puede garantizar el tratamiento de datos personales con el aliado.
- La app no logra sincronizar sin duplicados en red intermitente.

Declarar estos criterios demuestra criterio de producto, no debilidad.

---

## 9. Guion de 50 segundos

> "Técnicamente ya está montado: backend, base de datos, mapa en vivo, panel y app Android corren en Docker detrás de Cloudflare. Lo que falta son dos canales y el endurecimiento, no una plataforma nueva. El costo variable real es el SMS; por eso evaluamos dos proveedores y llevamos la cotización a la mentoría. Los riesgos están identificados con dueño y mitigación: iOS sin compilar, voz en el WebView, privacidad. Y los aliados son concretos: una UGR para el simulacro, la universidad para validar y un operador o agregador para el canal SMS."

---

## 10. Checklist antes de congelar

- [ ] Hay al menos una cotización real de SMS (o el compromiso de traerla).
- [ ] Cada riesgo tiene probabilidad, impacto, mitigación y dueño.
- [ ] Se distingue costo fijo de costo por unidad.
- [ ] Los aliados están nombrados con una petición concreta, no "posibles interesados".
- [ ] El aviso de privacidad y la regla de datos inventados están en la diapositiva.
- [ ] Están escritos los criterios para no continuar.
