# Verificación de reportes: duplicados y fotos

Qué hace el backend para ayudar al operador a detectar **reportes duplicados** y **fotos falsas**,
cómo probarlo y qué tan bien funciona. Todo corre en segundo plano y **nunca borra, fusiona ni
bloquea un reporte**: solo deja marcas. La decisión final siempre es del operador.

Autor: Alvaro (rama `Alvaro`). Ver también [WHATSAPP.md](WHATSAPP.md) (envíos y seguimiento por WhatsApp).

---

## 1. Resumen rápido

| Qué | Dónde se ve | Necesita internet |
|---|---|---|
| Posible duplicado (con puntaje y motivos) | Panel admin → Necesidades / Daños | No |
| Foto repetida (ya usada en otro reporte) | Panel admin | No |
| Foto con metadatos de IA (Gemini, DALL·E…) | Panel admin | No |
| Foto incoherente con el reporte (Groq) | Panel admin | Sí (si falla, se reintenta) |

Panel admin en local: **http://localhost:8444** (contraseña: `ADMIN_PASSWORD` de `backend/.env`).
Las marcas aparecen debajo del tipo de cada reporte; pasando el mouse se ven los motivos.

---

## 2. Duplicados

**Código:** `backend/src/duplicados/`
- `puntaje.ts` — la lógica (funciones puras, con pruebas en `puntaje.test.ts`).
- `duplicados.module.ts` — la detección al crear y el endpoint para descartar.
- Se llama desde `necesidades.module.ts` y `danos.module.ts` justo después de insertar.

**Cómo decide.** Compara el reporte nuevo con los de las últimas 72 h de la misma ciudad. Cada
coincidencia suma puntos y queda escrita como una "señal" que el operador puede leer:

| Señal | Puntos | Detalle |
|---|---|---|
| Mismo teléfono | +0.35 | Ignora el `57` y los espacios |
| Mismo tipo | +0.20 | Sin tildes ni mayúsculas |
| Misma zona | +0.25 | Mismo sector o a menos de 150 m (a menos de 400 m: +0.15) |
| Descripción parecida | hasta +0.30 | Trigramas de caracteres: tolera errores de tipeo |
| Mismos números | +0.20 | Dirección y cantidades coinciden ("Calle 48 # 52-10", "somos 4") |
| Números distintos | −0.30 | La mayoría de los números del reporte con menos datos no está en el otro |

Desde **0.6** se marca como posible duplicado del reporte más parecido.

Detalles importantes:
- En necesidades, el texto comparado incluye la **dirección del formulario "Necesito ayuda"**
  (se guarda como nombre del sector que crea cada reporte).
- Si uno de los dos no dio dirección, eso **no** cuenta como "números distintos".
- La dirección se compara como secuencia: "Calle 48 # 52-10" y "Calle 48 # 10-85" son casas distintas.

**Campos nuevos en la API** (necesidades y daños): `posible_duplicado_de`, `similitud_duplicado`
(0 a 1) y `senales_duplicado` (lista de `{ nombre, detalle, peso }`).

**Endpoint del operador:** `POST /api/duplicados/:tabla/:id/descartar` (header `x-admin-password`),
con `tabla` = `necesidades` o `reportes_danos`. Es el botón **"No es duplicado"** del panel.

**Configuración** (`backend/.env`): `DUPLICADOS_UMBRAL=0.6`, `DUPLICADOS_VENTANA_HORAS=72`.

---

## 3. Verificación de fotos

**Código:** `backend/src/imagenes/`
- `imagenes.module.ts` — carga la foto, calcula su huella, busca repetidas, llama a Groq y guarda.
- `decision.ts` — combina las señales (función pura, pruebas en `decision.test.ts`).
- `marcas-ia.ts` — busca metadatos de IA (pruebas en `marcas-ia.test.ts`).
- `groq.ts` — llamada al modelo de visión.
- Frontend: `interfaz web/src/marcasIa.ts` y `interfaz web movile/src/marcasIa.ts`.

Se ejecuta en segundo plano al crear una necesidad o un daño con foto. Tres señales:

1. **Foto repetida** (sin internet): huella sha256 del archivo. Si la misma foto ya está en un
   reporte **anterior** (necesidad o daño), queda sospechosa: "La misma foto ya se usó en la necesidad #X".
2. **Metadatos de IA** (sin internet): Gemini, ChatGPT/DALL·E, Firefly, Midjourney, etc. escriben en el
   archivo que la imagen es generada (estándar IPTC `trainedAlgorithmicMedia` o el nombre de la
   herramienta). La app comprime la foto en el navegador y eso **borra los metadatos**, así que
   `compressImage` los busca en el archivo original y los deja en un comentario del JPEG
   comprimido (`MONITOR-IA:…`). El backend lo lee. Con marca de IA: "🤖 Imagen generada con IA".
   - C2PA solo **no** cuenta como IA (algunos celulares la ponen en fotos reales); se muestra como dato.
3. **Groq** (con internet): modelo de visión `qwen/qwen3.8-27b`. Dice si es foto real, captura de
   pantalla, meme, etc., y si es **coherente con el tipo y la descripción** del reporte.
   - Sin conexión o sin claves: queda "sin verificar" y se reintenta cada 10 minutos.

Resultado guardado en `verificacion_imagen` (y la huella en `imagen_hash`):
`{ estado: verificada | sospechosa | sin_verificar, puntaje, tipo_imagen, motivos[], repetida_de }`.
El **puntaje es la confianza en que la foto es real y del lugar** (no el nivel de sospecha):
el panel muestra "confianza 5 %", "confianza 90 %", etc.

**Endpoints (admin):**
- `POST /api/imagenes/:tabla/:id/verificar` — verifica (o vuelve a verificar) una foto.
- `POST /api/imagenes/reintentar` — reintenta ya las que quedaron sin verificar.

**Configuración** (`backend/.env`):
- `GROQ_API_KEYS=clave1,clave2` — una o varias; si una se agota, prueba la siguiente. Sin claves
  solo funcionan la foto repetida y los metadatos. **Nunca subir las claves a git.**
- `GROQ_VISION_MODEL=qwen/qwen3.8-27b` (era el único modelo con visión en la cuenta).

**Seguridad:** solo se descargan fotos de `res.cloudinary.com` o `/uploads/` (el campo `imagen`
lo envía el usuario; aceptar cualquier URL permitiría que el servidor pidiera direcciones internas).

### Lo que la verificación NO puede hacer (decirlo así en el pitch)

- **Groq no detecta imágenes de IA realistas.** En pruebas, a una imagen de Gemini le dio 5 % de
  probabilidad de IA (y lo mismo a fotos reales), e inventó detalles ("terremoto en Turrialba").
  Sus motivos son señales para el operador, no verdad.
- **Sin metadatos no hay forma confiable de detectar IA.** Si la imagen pasó por WhatsApp, una
  captura de pantalla, un recorte o se descargó desde una página web (no con el botón de
  descarga de Gemini), los metadatos y la marca de agua visible se pierden. La marca invisible de
  Google (SynthID) no tiene API pública. En ese caso decide el operador.
- No se verifican las fotos de **evidencias** ni las que se cambian al **editar** un reporte.
- Las fotos se envían a Groq (servicio externo): declararlo en la política de datos (Ley 1581).

---

## 4. KPI: qué tan bien detecta duplicados

Script: `backend/scripts/kpi-duplicados.ts`. Resultado: `backend/scripts/kpi-duplicados.resultado.md`.

```sh
cd backend
npx tsx scripts/kpi-duplicados.ts                 # semilla 2026, 300 eventos
npx tsx scripts/kpi-duplicados.ts 7 300 0.5       # otra semilla, la mitad sin dirección
```

Usa un **conjunto SINTÉTICO etiquetado** (no son datos reales; semilla fija, reproducible):
300 situaciones distintas en barrios de Manizales, cada una con 0 a 3 duplicados (otra redacción,
errores de tipeo, sin tildes, desde el mismo teléfono o el de un vecino) y casos difíciles a
propósito (dos familias del mismo barrio que escriben casi igual).

Resultados con el umbral de producción (0.6), en 3 semillas:

| Escenario | Precisión | Exhaustividad |
|---|---|---|
| Los reportes dicen la dirección | **99.5 – 100 %** | **93.3 – 96.3 %** |
| La mitad no la dice | 72.6 – 74.4 % | 68.3 – 69.9 % |
| Ninguno la dice | 56.0 – 59.5 % | 69.3 – 71.1 % |

Tiempo: ~13 ms por reporte contra 500 candidatos.

**Lectura:** el KPI del reto (> 90 %) se cumple cuando el reporte trae dirección o datos concretos.
Sin ellos, dos casos del mismo barrio redactados igual no los distingue ni una persona: el sistema
los marca y decide el operador. Por eso conviene que la dirección del formulario sea obligatoria
o muy visible.

Cómo se llegó a estos números: la primera versión daba ~60 %. Se analizaron los errores uno por uno
y se mejoró el **algoritmo** (señal de números/dirección, comparación como secuencia, no penalizar
cuando falta la dirección), validando con varias semillas para no ajustar al conjunto de prueba.

---

## 5. Migraciones nuevas

En `backend/drizzle/` (se aplican solas al arrancar el backend):

| Archivo | Qué agrega |
|---|---|
| `0015_necesidades_seguimiento.sql` | `necesidades.seguimiento_enviado_at` (ver WHATSAPP.md) |
| `0016_duplicados.sql` | `posible_duplicado_de`, `similitud_duplicado`, `senales_duplicado` |
| `0017_verificacion_imagen.sql` | `imagen_hash`, `verificacion_imagen` |

Las tres van en `necesidades` y, las dos últimas, también en `reportes_danos`.
(En `dev` se renumeraron: `0013_wooden_siren`, `0014_co2_ionosfera`, `0015_necesidades_seguimiento`.)

### ⚠️ Fechas de las migraciones (importante para quien cree una nueva)

Drizzle aplica una migración solo si su fecha (`when` en `drizzle/meta/_journal.json`) es **mayor
que la de la última migración aplicada** en esa base; si no, la **salta en silencio**.

En `dev`, `0014_co2_ionosfera` quedó con `when = 1795300000000`, que es el **21 de noviembre de
2026 a las 5:26 p. m. (hora de Colombia)**: una fecha futura. Por eso:

- `0017_verificacion_imagen` tiene `when = 1795300000001` (justo después), para que sí se aplique.
- **Cualquier migración que generes con `npm run db:generate` antes de esa hora** tendrá una fecha
  menor y no se aplicará en las bases que ya tienen la de CO₂. Después de generarla, abre
  `_journal.json` y súbele el `when` a un número mayor que el de la última entrada.
- Si a tu base local le faltan tablas o columnas, lo más fácil es reiniciarla (se vuelve a crear
  completa al arrancar el backend).

---

## 6. Métricas de impacto (para el pitch)

**Código:** `backend/src/metricas/metricas.module.ts` → `GET /api/metricas` (pública: solo números
agregados, sin datos personales). En el panel admin: bloque **"📈 Impacto medido (en vivo)"** en
Resumen, que se actualiza cada minuto.

Todas las cifras se calculan **en vivo desde la base de datos**; nada es estimado:

| Métrica | Cómo se calcula |
|---|---|
| Reportes recibidos | Necesidades + daños (y cuántos en las últimas 24 h) |
| Posibles duplicados marcados | Reportes con `posible_duplicado_de`; y cuántas marcas descartó el operador (auditoría) |
| Fotos sospechosas | `verificacion_imagen`: analizadas, verificadas, sospechosas, repetidas, con marcas de IA |
| Necesidades atendidas | Estado "atendida" y su porcentaje |
| Tiempo hasta la atención | **Mediana** entre la creación y la primera vez que la auditoría la marca "atendida" (panel, quien reportó o WhatsApp) |
| Tiempo hasta el primer voluntario | **Mediana** entre la creación y el primer "Yo te ayudo" |
| Seguimientos por WhatsApp | Preguntas enviadas y respuestas SÍ/NO (auditoría con `codigo = 'wa-seguimiento'`) |

Las medianas dicen cuántos casos tienen ("mediana de N casos"): con pocos casos no son concluyentes.
Los datos sembrados desde `bk.sql` no tienen auditoría, así que solo cuentan los casos nuevos.

---

## 7. Privacidad de los teléfonos (Ley 1581)

**Código:** `backend/src/common/privacidad.ts` (pruebas en `privacidad.test.ts`), registrado como
interceptor global en `app.module.ts` y aplicado también al stream de eventos (`events.module.ts`).

Antes, cualquiera podía consultar `GET /api/necesidades` o `GET /api/danos` sin contraseña y ver los
teléfonos de quienes piden ayuda. Ahora, en toda respuesta **GET pública** y en los **eventos en vivo**:

| Se oculta (`*** *** **67`) | Sigue visible |
|---|---|
| Quien reporta: necesidades, daños, mascotas | Ofrecimientos y viviendas (se publican para ser contactados) |
| Contactos de los sectores (cada "Necesito ayuda" crea uno con el teléfono de quien reporta) | Puntos de apoyo, centros de acopio, eventos (institucionales) |
| Voluntario responsable y lista de voluntarios | |
| Esos mismos datos en el buscador y en `/api/public/reportes` | |

- Con el header `x-admin-password` válido (el panel admin lo envía) se ve todo completo.
- Los envíos de WhatsApp no cambian: el backend usa los teléfonos de la base, no los de la respuesta.
- En el mapa, si el teléfono está oculto, el botón "Llamar por WhatsApp" se reemplaza por:
  "🔒 El teléfono está protegido. Usa «Yo te ayudo» y le avisamos por WhatsApp a quien reportó."
- Se conservan los 2 últimos dígitos para que cada persona reconozca su propio reporte.

---

## 8. Pruebas

```sh
cd backend
npx tsx --test src/duplicados/puntaje.test.ts src/imagenes/*.test.ts src/seguimiento/parse-respuesta.test.ts src/common/privacidad.test.ts
```

31 pruebas (puntaje de duplicados, decisión de fotos, metadatos de IA, respuestas SÍ/NO y privacidad).
Los `*.test.ts` no entran al build (`tsconfig.build.json`).

### Probar a mano en local

1. Backend (`npm run start:dev` en `backend/`), app web (`npm run dev` en `interfaz web/`) y panel
   (`npm run dev` en `interfaz web admin/`, puerto 8444).
2. En la app, publica dos "NECESITO AYUDA" casi iguales (mismo tipo, misma dirección, punto cercano,
   descripción un poco distinta). En el panel, el segundo aparece como "Posible duplicado de #X".
3. Sube la misma foto en dos reportes: el segundo sale como "Foto repetida".
4. Para la IA: descarga una imagen **con el botón de descarga de Gemini** (archivo
   `Gemini_Generated_Image_….png`), recarga la app con Ctrl+F5 y súbela.
5. Sin teléfono (o con uno inválido) no se envía ningún WhatsApp.
