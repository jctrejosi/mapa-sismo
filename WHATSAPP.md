# WhatsApp (vía Vassago)

El backend envía dos mensajes por WhatsApp:

1. **NECESITO AYUDA**: al publicar, le llega el código de edición de 4 dígitos a quien reporta.
2. **PUEDO AYUDAR**: a quien pidió ayuda le llegan el nombre y el teléfono del voluntario.

Los envía [Vassago](https://github.com/jctrejosi/Vassago) (`whatsapp_history`, rama `Alvaro`) desde el
WhatsApp Business del equipo. Si `VASSAGO_URL` está vacía, la app funciona igual pero no envía mensajes.

## Probar en local

1. **mapa-sismo**: `git pull` y, en `backend/.env`, la línea
   `VASSAGO_URL=http://127.0.0.1:10000` (ya viene en `.env.example`).
   Usa `127.0.0.1`, no `localhost`: Node prueba IPv6 primero y Vassago solo escucha en IPv4.
2. **Vassago**: `git checkout Alvaro && git pull`, y luego:

   ```sh
   cd whatsapp_history
   npm install
   node backend/index.js   # abre Chrome con el QR de WhatsApp Web
   ```

   Escanea el QR con el celular del equipo (WhatsApp → Dispositivos vinculados).
   La sesión queda en `.wwebjs_auth/`; no hay que volver a escanear.

## Cuidado

- **Un solo Vassago por número.** Si varias personas vinculan el mismo número a la vez, sube el riesgo
  de que WhatsApp lo bloquee. Lo normal es que lo corra una sola persona.
- **No uses tu WhatsApp personal:** Vassago copia los chats del número vinculado en su base de datos.
- **Pruebas:** usa solo reportes creados por ti. Los datos de `backups/bk.sql` tienen teléfonos reales,
  y un "PUEDO AYUDAR" sobre ellos le escribe a esas personas.
