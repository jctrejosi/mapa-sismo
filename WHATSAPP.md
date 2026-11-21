# WhatsApp (vía Vassago)

El backend envía y recibe mensajes de WhatsApp a través de
[Vassago](https://github.com/jctrejosi/Vassago) (`whatsapp_history`, **rama `Alvaro`**), que maneja una
sesión de WhatsApp Web con el **WhatsApp Business del equipo**. Si `VASSAGO_URL` está vacía, la app
funciona igual pero no envía mensajes.

Autor: Alvaro (rama `Alvaro`). Ver también [VERIFICACION.md](VERIFICACION.md) (duplicados y fotos).

## 1. Qué mensajes hay

| Cuándo | A quién | Qué dice | Código |
|---|---|---|---|
| Se publica un "NECESITO AYUDA" (y otros reportes) | Quien reporta | Código de edición de 4 dígitos | `notifyReporteWhatsapp` en cada módulo |
| Alguien marca "PUEDO AYUDAR" | Quien pidió ayuda | Nombre y teléfono del voluntario | `voluntarios.module.ts` |
| Seguimiento de solicitudes antiguas | Quien reportó | "¿Ya fue resuelta? Responde SÍ o NO" | `backend/src/seguimiento/` |

Todo sale por `sendWhatsappText` en `backend/src/common/whatsapp.ts`: si `VASSAGO_URL` está definida
usa Vassago (`POST /api/send`); si no, la API de Meta (`WHATSAPP_TOKEN`, sin configurar hoy).
Si un envío falla, el backend escribe el motivo en su log (`⚠ Vassago respondió …`).

## 2. Seguimiento de solicitudes antiguas (SÍ/NO)

**Código:** `backend/src/seguimiento/seguimiento.module.ts` (prueba: `parse-respuesta.test.ts`).

- **Ronda automática cada hora:** busca necesidades en estado "requiere" con más de `SEGUIMIENTO_DIAS`
  días y les pregunta por WhatsApp si ya se resolvieron. Máximo `SEGUIMIENTO_LOTE` mensajes por ronda,
  con 3 s entre cada uno (para no arriesgar el número). No vuelve a preguntar antes de N días.
- **Viene APAGADA** (`SEGUIMIENTO_ACTIVO=false`): la base local tiene teléfonos reales de `bk.sql` y
  escribiría a personas reales. Encenderla solo con datos propios o en producción.
- **Respuestas** (llegan de Vassago a `POST /api/whatsapp/webhook`, protegido con clave):
  - **"sí"** → la necesidad pasa a "atendida".
  - **"no"** → sube a prioridad "alta".
  - Ignora mayúsculas y tildes ("si", "SI", "Sí", "NO", "Nó"…). No hace falta escribir el código.
  - Otro texto, si esa persona tiene un seguimiento reciente → se le pide responder solo SÍ o NO.
  - Cualquier otro mensaje al número del equipo se ignora.
  - Cada cambio queda en auditoría y aparece en el mapa en tiempo real.
- **Para la demo** (admin, header `x-admin-password`):
  - `POST /api/seguimiento/:id/enviar` — pregunta ya por la necesidad `:id`.
  - `POST /api/seguimiento/ronda` — ejecuta una ronda completa ya.

  ```powershell
  Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/seguimiento/ID/enviar -Headers @{ 'x-admin-password' = 'admin123' }
  ```

**Por qué texto y no botones:** los botones de respuesta rápida solo existen en la API oficial de Meta
(requiere verificar el negocio y aprobar plantillas). Las encuestas de WhatsApp Web se probaron y
fallaban (no se entregaban y no se podía leer el voto), así que se dejó la respuesta escrita.

## 3. Configuración

**mapa-sismo, `backend/.env`** (todo viene en `.env.example`):

```env
VASSAGO_URL=http://127.0.0.1:10000        # 127.0.0.1, NO localhost (ver abajo)
WHATSAPP_WEBHOOK_SECRET=cambia-esta-clave # igual a BOT_WEBHOOK_SECRET de Vassago
SEGUIMIENTO_ACTIVO=false
SEGUIMIENTO_DIAS=3
SEGUIMIENTO_LOTE=20
FRONTEND_URL=https://monitor-sismico.jcti.xyz  # enlace que va dentro del WhatsApp
```

**Vassago, `whatsapp_history/.env`** (viene en su `.env.example`):

```env
DATABASE_URL=postgresql://...             # una base propia; si no se pone, usa la de Supabase del código
BOT_WEBHOOK_URL=http://127.0.0.1:3000/api/whatsapp/webhook
BOT_WEBHOOK_SECRET=cambia-esta-clave      # igual a WHATSAPP_WEBHOOK_SECRET
BOT_WEBHOOK_ALL=1                         # reenvía las respuestas de todos los chats
HEADLESS=1                                # sin ventana de Chrome
```

En producción hay que **cambiar la clave secreta** en los dos lados.

## 4. Probar en local

1. **mapa-sismo:** `git pull` y crear `backend/.env` a partir de `.env.example`.
2. **Vassago:** `git checkout Alvaro && git pull`, y luego:

   ```sh
   cd whatsapp_history
   npm install
   node backend/index.js
   ```

   La primera vez hay que vincular el número: con `HEADLESS=1` no se abre ventana; quitarlo para ver
   el QR en Chrome, o leerlo en `GET /api/status` (campo `qr`), o pedir un código con
   `POST /api/pairing`. Escanear con el celular del equipo (WhatsApp → Dispositivos vinculados).
   La sesión queda en `.wwebjs_auth/`; no hay que volver a escanear.
3. Publicar un "NECESITO AYUDA" con un número de prueba → llega el código. Hacer "PUEDO AYUDAR" sobre
   ese reporte → llegan el nombre y el teléfono del voluntario.

## 5. Problemas que ya se resolvieron (por si vuelven a aparecer)

| Síntoma | Causa | Arreglo |
|---|---|---|
| `fetch failed` en el backend | Node resuelve `localhost` a IPv6 y Vassago solo escucha en IPv4 | Usar `127.0.0.1` en `VASSAGO_URL` |
| "No se encontró el chat" | Vassago solo enviaba a números con chat previo | Vassago resuelve el número y envía igual (commit en rama `Alvaro`) |
| El "sí" no encontraba la solicitud | WhatsApp entrega un id interno (`…@lid`), no el teléfono | Vassago traduce el id al número (`chat.phone_number`) |
| Nada se envía aunque dice "conectado" | La página de WhatsApp Web se recargó por dentro ("detached Frame") | Reiniciar Vassago |
| El mapa no carga (`react-is`) | Faltaba la dependencia de `recharts` | Ya está en `interfaz web/package.json` |

## 6. Cuidado

- **Un solo Vassago por número.** Si varias personas vinculan el mismo número a la vez, sube el riesgo
  de que WhatsApp lo bloquee. Lo normal es que lo corra una sola persona (o el servidor).
- **WhatsApp Web no es oficial:** muchos mensajes seguidos a gente que no tiene guardado el número
  pueden hacer que lo bloqueen.
- **No usar un WhatsApp personal:** Vassago copia los chats del número vinculado en su base de datos.
- **Pruebas:** usar solo reportes propios. Los datos de `backups/bk.sql` tienen teléfonos reales, y un
  "PUEDO AYUDAR" o un seguimiento sobre ellos le escribe a esas personas.
- **Ley 1581:** los teléfonos son datos personales; no subir `.env` ni bases con datos reales.
