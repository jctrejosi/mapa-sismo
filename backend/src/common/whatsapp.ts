/**
 * Notificaciones por WhatsApp: vía Vassago (whatsapp_history, WhatsApp Web)
 * o vía WhatsApp Business Cloud API de Meta.
 *
 * Configuración por variables de entorno:
 *   VASSAGO_URL               -> URL de Vassago; si existe, tiene prioridad
 *                               (en el VPS: http://vassago_whatsapp:10000, sin auth)
 *   VASSAGO_USER / VASSAGO_PASSWORD
 *                             -> Basic Auth; sólo se envía si VASSAGO_PASSWORD
 *                                está definida (para la URL pública con Cloudflare)
 *   WHATSAPP_TOKEN            -> token de acceso de la app de Meta
 *   WHATSAPP_PHONE_NUMBER_ID  -> id del número de WhatsApp Business
 *   FRONTEND_URL              -> URL pública del frontend (para incluir en el mensaje)
 *
 * Sin credenciales los envíos se omiten (el resto de la app sigue igual);
 * cuando están configuradas, cada reporte envía su confirmación con el
 * código PIN/radicado al teléfono del usuario.
 */

export function whatsappConfigured(): boolean {
  return Boolean(
    process.env.VASSAGO_URL || (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
  );
}

/** Cabeceras para Vassago: sólo añade Basic Auth si hay contraseña configurada. */
function vassagoHeaders(): Record<string, string> {
  const base: Record<string, string> = { 'Content-Type': 'application/json' };
  const password = process.env.VASSAGO_PASSWORD;
  if (!password) return base; // URL interna en el VPS: sin auth
  const user = process.env.VASSAGO_USER || 'vassago';
  return {
    ...base,
    Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
  };
}

/** Normaliza teléfonos colombianos a formato internacional (57XXXXXXXXXX). */
export function toWhatsappNumber(phone: unknown): string | null {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('57') && digits.length === 12) return digits;
  if (digits.length === 10) return `57${digits}`;
  return null; // solo números colombianos de 10 dígitos (o ya internacionalizados)
}

/** Envía un mensaje de texto simple por WhatsApp. Devuelve true si se aceptó. */
export async function sendWhatsappText(to: string, body: string): Promise<boolean> {
  if (!whatsappConfigured()) return false;
  try {
    if (process.env.VASSAGO_URL) {
      const res = await fetch(`${process.env.VASSAGO_URL.replace(/\/+$/, '')}/api/send`, {
        method: 'POST',
        headers: vassagoHeaders(),
        body: JSON.stringify({ phone: to, message: body }),
        // Holgado: si la página de WhatsApp Web se cayó, Vassago reinicia la sesión
        // (hasta 90 s) y reintenta. Los envíos van en segundo plano, no frenan al usuario.
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) console.warn(`⚠ Vassago respondió ${res.status}: ${await res.text()}`);
      return res.ok;
    }
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { body },
        }),
        // Nunca bloquear el flujo: si la API de Meta tarda, se aborta y se omite.
        signal: AbortSignal.timeout(10000),
      },
    );
    return res.ok;
  } catch (e) {
    console.warn(`⚠ WhatsApp: fallo al enviar: ${(e as Error).message}`);
    return false;
  }
}

/**
 * Envía la confirmación de un reporte con su código de edición
 * (fire-and-forget). Si el teléfono no es válido o no hay credenciales,
 * no hace nada.
 */
export function notifyReporteWhatsapp(
  telefono: unknown,
  tipo: string,
  codigo: string,
  detalle?: string,
): void {
  const to = toWhatsappNumber(telefono);
  if (!to) return;
  const web = process.env.FRONTEND_URL ?? 'https://monitor-sismico.jcti.xyz';
  const body = [
    `🇨🇴 Monitor sísmico — tu ${tipo} quedó registrado ✔`,
    `Código: ${codigo}`,
    `Usa ese código en la página para editar o confirmar tu reporte: ${web}`,
    detalle,
  ]
    .filter(Boolean)
    .join('\n');
  sendWhatsappText(to, body)
    .then((ok) => {
      if (!ok && whatsappConfigured()) {
        console.warn(`⚠ WhatsApp: no se pudo enviar la confirmación a ${to}`);
      }
    })
    .catch(() => {
      /* silencioso: no bloquear el flujo del reporte */
    });
}
