/**
 * Notificaciones en la bandeja del sistema (Android e iOS).
 *
 * Las notificaciones de la app (alertas de CO₂, nuevas solicitudes, reportes…)
 * se ven como ventanitas dentro de la app. Este servicio las publica además en
 * el panel de notificaciones del teléfono, para que se vean también con la app
 * en segundo plano.
 *
 * Todo es «best effort»: si el permiso se niega o el plugin falla, la app sigue
 * funcionando igual y las notificaciones se ven dentro de ella.
 */
import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { notificationId, shouldNotifyOutsideApp, systemBody, systemTitle } from './notificationText'

const CHANNEL_ID = 'alertas'
const GROUP = 'monitor-sismico'

let channelReady = false

function isNative(): boolean {
  return Capacitor.isNativePlatform()
}

/**
 * Pide el permiso de notificaciones si todavía no se ha decidido (Android 13+ e
 * iOS). Si ya se concedió o se negó no vuelve a mostrar el diálogo.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (!isNative()) return false
  try {
    let status = await LocalNotifications.checkPermissions()
    if (status.display === 'prompt' || status.display === 'prompt-with-rationale') {
      status = await LocalNotifications.requestPermissions()
    }
    return status.display === 'granted'
  } catch {
    return false
  }
}

/** Android 8+ exige un canal; con importancia alta suena y aparece como aviso. */
async function ensureChannel(): Promise<void> {
  if (channelReady || Capacitor.getPlatform() !== 'android') return
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Alertas y avisos',
    description: 'Alertas de CO₂, solicitudes de ayuda y reportes nuevos',
    importance: 4,
    visibility: 1,
    vibration: true,
  })
  channelReady = true
}

export interface NotificacionSistema {
  id: string
  type: string
  mensaje: string
  ciudad: string | null
}

/** Publica la notificación en la bandeja del sistema si hay permiso. */
export async function showSystemNotification(n: NotificacionSistema): Promise<void> {
  if (!isNative() || !shouldNotifyOutsideApp(n.type)) return
  try {
    const status = await LocalNotifications.checkPermissions()
    if (status.display !== 'granted') return
    await ensureChannel()
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId(n.id),
          title: systemTitle(n.type),
          body: systemBody(n),
          channelId: CHANNEL_ID,
          group: GROUP,
          extra: { type: n.type },
        },
      ],
    })
  } catch {
    /* sin permiso o sin plugin: se queda solo dentro de la app */
  }
}
