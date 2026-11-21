# Componente 3 · Conocimiento utilizado (15 pts)

> Contexto independiente para la diapositiva 3 y las preguntas técnicas.
> Proyecto: **Monitor sísmico** (`mapa-sismo`).
> Regla: distinguir **lo implementado**, **lo medido** y **lo planificado**. No afirmar patentabilidad sin estudio.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿qué ciencia, patentes o TIC utiliza?
- **Peso:** 15 de 100.
- **Qué mira:** que la solución se apoye en conocimiento real y verificable (métodos, estándares, bases de datos, propiedad intelectual), no en una caja negra de IA.

Se gana mostrando **por qué cada pieza existe**, no listando tecnologías.

---

## 2. Conocimiento implementado, por problema que resuelve

| Problema | Método / tecnología | Dónde está | Por qué es la elección correcta |
|---|---|---|---|
| Enviar sin red y no duplicar | Cola persistente + **idempotencia por `client_id`** (UUID v4 en el dispositivo; `id_mensaje` del SMS como equivalente) | Contrato §6 de `CONTEXTO-PROYECTO.md`; el nodo ESP32 ya envía `X-Idempotency-Key` | Reintentar es obligatorio con red intermitente; sin clave idempotente, cada reintento infla el mapa |
| Decidir si dos reportes son el mismo | **Puntaje ponderado con señales explicables** (umbral configurable `DUPLICADOS_UMBRAL=0.6`): mismo teléfono (+0,35), mismo tipo (+0,20), misma zona (+0,25; a <400 m +0,15), descripción por **trigramas de caracteres** (hasta +0,30), números/dirección coincidentes (+0,20), números distintos (−0,30) | `backend/src/duplicados/puntaje.ts`, `duplicados.module.ts` | Es auditable: el operador ve *por qué* se marcó. Un modelo opaco no sirve en emergencias |
| Comparar direcciones sin falsos positivos | Comparación **como secuencia** ("Calle 48 # 52-10" ≠ "Calle 48 # 10-85") | `backend/src/duplicados/` | La nomenclatura colombiana es posicional; comparar como bolsa confunde casas vecinas |
| Verificar fotos | **SHA-256** para reutilización; lectura de **metadatos IPTC** (`trainedAlgorithmicMedia`) y **C2PA**; coherencia con modelo de visión (`GROQ_VISION_MODEL=qwen/qwen3.8-27b`) | `backend/src/imagenes/` (`decision.ts`, `marcas-ia.ts`, `groq.ts`) | Tres señales independientes, dos sin internet; límites declarados (§5) |
| Dictar un reporte | **STT híbrido**: nube (Groq) + respaldo local (Paimon); el audio sube al backend, que nunca expone claves al cliente | `backend/src/voz/stt-providers.ts`, `voz.module.ts` | Degradación elegante: sin nube sigue funcionando local |
| Clasificar el tipo de ayuda | LLM con **lista canónica cerrada** de 10 categorías; nunca inventa una nueva | `ia-service/app/` | Reduce la dispersión de categorías que rompe un tablero |
| Bot conversacional | **Function calling** (`realizar_reporte`, `buscar_ayuda`) con temperatura baja (0.1) y proveedores en cascada | `bot/app/` (`deepseek.py`, `llm.py`, `prompt.py`) | Menos creatividad = menos datos inventados; si falla un proveedor, pasa al siguiente |
| Controlar el costo de la IA | **Tope diario por API key** (`LLM_DAILY_BUDGET_USD`, por defecto 0.20 USD) y tope de tokens (`LLM_DAILY_TOKEN_LIMIT`) | `bot/app/budget.py`, `shared/llm_budget.py` | La IA es opcional, no un punto único de falla ni de gasto |
| Tiempo real sin polling | **Server-Sent Events** (`GET /api/events`) | `backend/src/events/events.module.ts` | Canal unidireccional simple, compatible con proxies y WebView |
| Nodo de emergencia sin internet | ESP32 como **AP WiFi + cola en LittleFS + puente HTTP/MQTT**; solo marca enviado con respuesta 2xx | `esp32/src/` (`store/queue.cpp`, `net/bridge.cpp`, `mqtt/client.cpp`) | La fiabilidad la da la cola persistente, no el QoS del broker |
| SOS entre teléfonos cercanos | **BLE GATT** con servicio y características propias; payload ≤ 180 bytes | `interfaz web movile/src/services/sosBeacon.ts`, `bleTransport.ts`, plugin nativo `SosBeacon` | Funciona sin infraestructura: el mensaje viaja de teléfono a teléfono |
| No exponer datos personales | Interceptor global que enmascara teléfonos en GET públicos **y en SSE**, conforme a **Ley 1581 de 2012** | `backend/src/common/privacidad.ts` | La privacidad no depende de que cada endpoint se acuerde |

**Proveedores de IA en cascada (orden de uso, si uno falla pasa al siguiente):** `LLM_PROVIDERS=groq,openrouter`; modelos `openai/gpt-oss-120b, qwen/qwen3.8-27b, openai/gpt-oss-20b`; clasificación con `DEEPSEEK_MODEL=deepseek-flash`. Todo sin clave funciona igual salvo las ayudas de IA.

---

## 3. Estándares y especificaciones abiertas

| Estándar | Uso |
|---|---|
| HTTP/1.1 + JSON (RFC 8259) | Contrato de la API |
| Server-Sent Events (WHATWG HTML) | Mapa y panel en vivo |
| UUID v4 (RFC 4122) | `client_id` / `visitor_id` |
| ISO 8601 en UTC | Fechas (`created_at`, `creado_en_cliente`) |
| SHA-256 (FIPS 180-4) | Huella de fotos (reutilización) |
| IPTC Photo Metadata / C2PA | Marcas de imágenes generadas por IA |
| MQTT (OASIS) | Puente opcional del nodo ESP32 |
| Bluetooth GATT (Bluetooth SIG) | Servicio de SOS por BLE |
| GSM SMS store-and-forward (3GPP TS 23.040) | Canal SMS planificado: señal de telefonía sin datos |
| CAP 1.2 (OASIS) | **Planificado** (exportar alertas); no implementado |

---

## 4. Evidencia medida (lo que sí se puede afirmar)

De `VERIFICACION.md` §4, con **conjunto sintético etiquetado**, semilla fija y código reproducible (`backend/scripts/kpi-duplicados.ts`):

| Escenario | Precisión | Exhaustividad |
|---|---|---|
| Los reportes dicen la dirección | **99,5 – 100 %** | **93,3 – 96,3 %** |
| La mitad no la dice | 72,6 – 74,4 % | 68,3 – 69,9 % |
| Ninguno la dice | 56,0 – 59,5 % | 69,3 – 71,1 % |

- Costo computacional: **~13 ms por reporte** contra 500 candidatos.
- Método: 300 situaciones sintéticas en barrios de Manizales, 0–3 duplicados por situación (otra redacción, errores de tipeo, sin tildes, mismo teléfono o el de un vecino), validado con **tres semillas** para no ajustar al conjunto de prueba.
- La primera versión daba ~60 %; se mejoró el algoritmo (señal de números/dirección, comparación secuencial, no penalizar la ausencia de dirección).

**Cómo decirlo:** "medimos 99,5–100 % de precisión **cuando el reporte trae dirección**, sobre un conjunto sintético declarado como tal". Nunca "detectamos el 100 % de duplicados reales".

Pruebas existentes (31 en total): puntaje de duplicados, decisión de fotos, metadatos de IA, respuestas SÍ/NO y privacidad (`src/duplicados/puntaje.test.ts`, `src/imagenes/*.test.ts`, `src/seguimiento/parse-respuesta.test.ts`, `src/common/privacidad.test.ts`). Comando:

```sh
cd backend && npx tsx --test src/duplicados/puntaje.test.ts src/imagenes/*.test.ts src/seguimiento/parse-respuesta.test.ts src/common/privacidad.test.ts
```

---

## 5. Límites que hay que declarar (suman credibilidad)

- **La visión no detecta imágenes sintéticas realistas.** En pruebas propias dio 5 % de probabilidad de IA tanto a una imagen generada como a fotos reales, e inventó detalles. Sus motivos son **señales para el operador**, no verdad.
- **Sin metadatos no hay detección confiable**: WhatsApp, captura o recorte los borran; SynthID no tiene API pública.
- **El duplicado sin dirección es ambiguo por diseño**: dos familias del mismo barrio escriben casi igual; el sistema marca y **decide el operador**.
- **El LLM es opcional**: si se cae, el reporte se guarda igual.

---

## 6. Bases de datos y recursos de conocimiento

| Recurso | Para qué | Estado |
|---|---|---|
| Catálogo sísmico del **SGC** | Contexto de amenaza; corroboración | Por integrar |
| **USGS** ComCat / ShakeMap | Corroboración internacional y escenarios | Planificado |
| **OpenStreetMap** + Leaflet | Cartografía base sin licencia | En uso |
| **DANE** (marco geográfico, población) | Denominadores por comuna | Planificado |
| **UNGRD** (protocolos, EDAN) | Lenguaje y categorías de la respuesta oficial | Referencia de diseño |
| Estado del arte de reporte ciudadano: **Ushahidi, Sahana Eden, KoBoToolbox, HOT OSM** | Lecciones de despliegue y honestidad sobre novedad | Revisión para el pitch |

---

## 7. Propiedad intelectual y patentes (lo honesto)

**No hay estudio terminado.** Lo que se puede afirmar con seguridad:

1. **En la CAN, el software "como tal" no es patentable.** La **Decisión 486** (artículo 15) excluye los programas de computador como tales. Verificar el alcance exacto con un asesor antes de afirmarlo.
2. **Lo candidato a proteger no es "la app"**, sino combinaciones con efecto técnico: *cola offline con confirmación por SMS como respaldo* o *dictado por voz que produce un registro estructurado y georreferenciado*. Patentabilidad incierta.
3. **Alternativas reales:**
   - **Derecho de autor** sobre el software: registro ante la **Dirección Nacional de Derecho de Autor (DNDA)**.
   - **Secreto empresarial** sobre el algoritmo de puntaje y sus pesos.
   - **Marca** del producto.
   - **Publicación defensiva** para evitar que otro patente lo mismo.
4. **Búsqueda de estado del arte:** Google Patents, Espacenet, WIPO Patentscope y la base de la **SIC** (Superintendencia de Industria y Comercio). Documentar consultas, fecha y resultados, incluso negativos.

**Frase para el jurado:** "Nuestro entregable de propiedad intelectual es una **conclusión fundada**, no una promesa de patente. El valor defendible hoy es el método medido y el código, no un título."

---

## 8. Guion de 60 segundos

> "No usamos IA porque esté de moda. Usamos tres cosas auditables: una cola con identificador idempotente para no duplicar; un puntaje de similitud con señales explicables —teléfono, zona, texto por trigramas, dirección comparada como secuencia—; y verificación de fotos con hash y metadatos, dos de ellas sin internet. Medimos el duplicado sobre un conjunto sintético etiquetado: 99,5 a 100 % de precisión cuando el reporte trae dirección. Y en propiedad intelectual somos claros: en la CAN el software como tal no se patenta; protege el derecho de autor, el secreto del método y la marca."

---

## 9. Checklist antes de congelar

- [ ] Cada tecnología responde "qué problema resuelve".
- [ ] Las cifras del KPI dicen **conjunto sintético** y **condición** (con dirección).
- [ ] Los límites de la visión están escritos, no escondidos.
- [ ] La conclusión de patentes está redactada como conclusión, no como trámite iniciado.
- [ ] Se distingue "en uso" de "planificado" (CAP, PostGIS, USGS, DANE).
- [ ] Todo estándar citado existe y se usa de verdad en el código.
