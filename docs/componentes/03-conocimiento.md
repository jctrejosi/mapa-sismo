# Componente 3 · Conocimiento utilizado (15 pts)

> Contexto independiente para la diapositiva 3 y las preguntas técnicas del jurado.
> Proyecto: **Monitor sísmico** (`mapa-sismo`).
> Regla: distinguir siempre **lo implementado**, **lo medido** y **lo que solo está planificado**. Y no afirmar patentabilidad sin estudio.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿qué ciencia, patentes o TIC utiliza?
- **Peso:** 15 de 100.
- **Qué mira:** que la solución se apoye en conocimiento real y verificable (métodos, estándares, bases de datos, propiedad intelectual), no en una caja negra de IA.

El componente se gana mostrando **por qué cada pieza técnica existe**, no listando tecnologías.

---

## 2. Conocimiento implementado, por problema que resuelve

| Problema | Método / tecnología | Dónde está | Por qué es la elección correcta |
|---|---|---|---|
| Enviar sin red y no duplicar | Cola persistente + **idempotencia por `client_id`** (UUID v4 generado en el dispositivo; `id_mensaje` del proveedor SMS como equivalente) | Contrato §6 de `CONTEXTO-PROYECTO.md`; nodo ESP32 ya envía `X-Idempotency-Key` | Reintentar es obligatorio cuando la red es intermitente; sin clave idempotente, cada reintento infla el mapa |
| Decidir si dos reportes son el mismo | **Puntaje ponderado con señales explicables**: mismo teléfono (+0,35), mismo tipo (+0,20), misma zona (+0,25 / +0,15), descripción por **trigramas de caracteres** (hasta +0,30), coincidencia de números/dirección (+0,20), números distintos (−0,30). Umbral 0,6 | `backend/src/duplicados/puntaje.ts`, `duplicados.module.ts` | Es auditable: el operador ve *por qué* se marcó. Un modelo opaco no sirve para decisiones de emergencia |
| Comparar direcciones sin falsos positivos | Comparación **como secuencia** ("Calle 48 # 52-10" ≠ "Calle 48 # 10-85") | `backend/src/duplicados/` | En Colombia la nomenclatura es posicional; comparar como bolsa de números confunde casas vecinas |
| Verificar fotos | **SHA-256** del archivo para detectar reutilización; lectura de **metadatos IPTC** (`trainedAlgorithmicMedia`) y **C2PA**; modelo de visión para coherencia con el texto | `backend/src/imagenes/` (`decision.ts`, `marcas-ia.ts`, `groq.ts`) | Tres señales independientes, dos de ellas **sin internet**. Se declaran sus límites (ver §5) |
| Dictar un reporte | **STT híbrido**: nube (Groq) y respaldo local (Paimon); el audio se sube al backend, que nunca expone claves al cliente | `backend/src/voz/stt-providers.ts`, `voz.module.ts` | Degradación elegante: si no hay nube, sigue funcionando local |
| Clasificar el tipo de ayuda | LLM con **lista canónica cerrada** de 10 categorías; nunca inventa una nueva | `ia-service/app/` | Reduce la dispersión de categorías que rompe cualquier tablero |
| Tiempo real sin polling | **Server-Sent Events** (`GET /api/events`) | `backend/src/events/events.module.ts` | Un solo canal unidireccional, simple, compatible con proxies y con el WebView |
| Nodo de emergencia sin internet | ESP32 como **AP WiFi + cola en LittleFS + puente HTTP/MQTT**; solo marca enviado con respuesta 2xx | `esp32/src/` (`store/queue.cpp`, `net/bridge.cpp`, `mqtt/client.cpp`) | La fiabilidad la da la cola persistente, no el QoS del broker |
| SOS entre teléfonos cercanos | **BLE GATT** con servicio y características propias; payload ≤ 180 bytes | `interfaz web movile/src/services/sosBeacon.ts`, `bleTransport.ts`, plugin nativo `SosBeacon` | Funciona sin infraestructura: el mensaje viaja de teléfono a teléfono |
| No exponer datos personales | Interceptor global que enmascara teléfonos en GET públicos **y en el SSE**, consistente con **Ley 1581 de 2012** | `backend/src/common/privacidad.ts` | La privacidad no puede depender de que cada endpoint se acuerde |
| Controlar el costo de la IA | **Tope diario por API key** (`LLM_DAILY_BUDGET_USD`); la app funciona sin IA externa | `bot/app/budget.py` | La IA es opcional, no un punto único de falla |

---

## 3. Estándares y especificaciones abiertas

| Estándar | Uso en el proyecto |
|---|---|
| HTTP/1.1 + JSON (RFC 8259) | Contrato de la API |
| Server-Sent Events (WHATWG HTML) | Mapa y panel en vivo |
| UUID v4 (RFC 4122) | `client_id` / identificador de cliente |
| ISO 8601 en UTC | `creado_en_cliente`, fechas de la API |
| SHA-256 (FIPS 180-4) | Huella de fotos para detectar reutilización |
| IPTC Photo Metadata / C2PA | Marcas de imágenes generadas por IA |
| MQTT (OASIS) | Puente opcional del nodo ESP32 |
| Bluetooth GATT (Bluetooth SIG) | Servicio de SOS por BLE |
| GSM SMS store-and-forward (3GPP TS 23.040) | Canal SMS planificado: funciona con señal de telefonía sin datos |
| CAP 1.2 (OASIS) | **Planificado** para exportar alertas; no implementado |
| Ley 1581 de 2012 (Colombia) | Tratamiento de datos personales |

---

## 4. Evidencia medida (lo que sí se puede afirmar)

De `VERIFICACION.md` §4, con **conjunto sintético etiquetado**, semilla fija y código reproducible (`backend/scripts/kpi-duplicados.ts`):

| Escenario | Precisión | Exhaustividad |
|---|---|---|
| Los reportes dicen la dirección | **99,5 – 100 %** | **93,3 – 96,3 %** |
| La mitad no la dice | 72,6 – 74,4 % | 68,3 – 69,9 % |
| Ninguno la dice | 56,0 – 59,5 % | 69,3 – 71,1 % |

- Costo computacional: **~13 ms por reporte** contra 500 candidatos.
- Se validó con **tres semillas** para no ajustar al conjunto de prueba.
- La primera versión daba ~60 %; se mejoró el algoritmo (señal de números/dirección, comparación secuencial, no penalizar la ausencia de dirección).

**Cómo decirlo:** "medimos 99,5–100 % de precisión **cuando el reporte trae dirección**, sobre un conjunto sintético declarado como tal". Nunca decir "detectamos el 100 % de duplicados reales".

Otras pruebas existentes (31 en total): puntaje de duplicados, decisión de fotos, metadatos de IA, respuestas SÍ/NO y privacidad (`src/duplicados/puntaje.test.ts`, `src/imagenes/*.test.ts`, `src/seguimiento/parse-respuesta.test.ts`, `src/common/privacidad.test.ts`).

---

## 5. Límites que hay que declarar (y que suman credibilidad)

- **La IA de visión no detecta imágenes sintéticas realistas.** En pruebas propias dio 5 % de probabilidad de IA tanto a una imagen generada como a fotos reales, e inventó detalles. Sus motivos son **señales para el operador**, no verdad.
- **Sin metadatos no hay detección confiable**: al pasar por WhatsApp, captura de pantalla o recorte se pierden. SynthID no tiene API pública.
- **El duplicado sin dirección es ambiguo por diseño**: dos familias del mismo barrio escriben casi igual. El sistema marca y **decide el operador**.
- **El LLM es opcional**: si se cae DeepSeek, el reporte se guarda igual.

---

## 6. Bases de datos y recursos de conocimiento

| Recurso | Para qué | Estado |
|---|---|---|
| Catálogo sísmico del **SGC** | Contexto de amenaza y, en fase posterior, corroboración de eventos | Por integrar |
| **USGS** ComCat / ShakeMap | Corroboración internacional y escenarios | Planificado |
| **OpenStreetMap** + Leaflet | Cartografía base sin costo de licencia | En uso |
| **DANE** (marco geográfico, población) | Denominadores para indicadores por comuna | Planificado |
| **UNGRD** (protocolos, EDAN) | Lenguaje y categorías que usa la respuesta oficial | Referencia de diseño |
| Formatos abiertos de reporte ciudadano (Ushahidi, Sahana, KoBoToolbox, HOT OSM) | Estado del arte y lecciones de despliegue | Revisión para el pitch |

---

## 7. Propiedad intelectual y patentes (lo honesto)

**No hay estudio terminado.** Lo que se puede decir con seguridad:

1. **En la Comunidad Andina, el software "como tal" no es patentable.** La **Decisión 486 de la CAN** (artículo 15) excluye los programas de computador como tales. Verificar el alcance exacto con un asesor antes de afirmarlo en público.
2. **Lo candidato a proteger no es "la app"**, sino combinaciones con efecto técnico: por ejemplo, *cola offline con confirmación por SMS como respaldo* o *dictado por voz que produce un registro estructurado y georreferenciado*. Aun así, la patentabilidad es incierta.
3. **Alternativas reales:**
   - **Derecho de autor** sobre el software: registro ante la **Dirección Nacional de Derecho de Autor (DNDA)**.
   - **Secreto empresarial** sobre el algoritmo de puntaje y sus pesos.
   - **Marca** del producto.
   - **Publicación defensiva** para evitar que otro patente lo mismo.
4. **Búsqueda de estado del arte:** Google Patents, Espacenet, WIPO Patentscope y la base de la **SIC** (Superintendencia de Industria y Comercio). Documentar consultas, fecha y resultados, incluso si son negativos.

**Frase para el jurado:** "Nuestro entregable de propiedad intelectual es una **conclusión fundada**, no una promesa de patente. El valor defendible hoy es el método medido y el código, no un título."

---

## 8. Guion de 60 segundos

> "No usamos IA porque esté de moda. Usamos tres cosas que se pueden auditar: una cola con identificador idempotente para no duplicar, un puntaje de similitud con señales explicables —teléfono, zona, texto por trigramas, dirección comparada como secuencia— y verificación de fotos con hash y metadatos, dos de ellas sin internet. Medimos el duplicado sobre un conjunto sintético etiquetado: 99,5 a 100 % de precisión cuando el reporte trae dirección. Y en propiedad intelectual somos claros: en la CAN el software como tal no se patenta; lo que protege es el derecho de autor, el secreto del método y la marca."

---

## 9. Checklist antes de congelar

- [ ] Cada tecnología de la diapositiva responde "qué problema resuelve".
- [ ] Las cifras del KPI dicen **conjunto sintético** y **condición** (con dirección).
- [ ] Los límites de la IA de visión están escritos, no escondidos.
- [ ] La conclusión de patentes está redactada como conclusión, no como trámite iniciado.
- [ ] Se distingue "en uso" de "planificado" (CAP, PostGIS, USGS, DANE).
- [ ] Todo estándar citado existe y se usa de verdad en el código.
