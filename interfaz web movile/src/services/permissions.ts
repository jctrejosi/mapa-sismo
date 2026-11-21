import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import { BleClient } from '@capacitor-community/bluetooth-le'
import { SosBeacon } from './sosNative'
import { ensureNotificationPermission } from './systemNotifications'

export interface PermissionsResult {
  ok: boolean
  location: boolean
  bluetooth: boolean
  error?: string
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Comprueba y solicita los permisos que la app necesita al arrancar:
 * ubicación y Bluetooth (permisos + radio encendido).
 *
 * Si ya están concedidos, las llamadas nativas retornan sin mostrar diálogos.
 */
export async function ensurePermissions(): Promise<PermissionsResult> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: true, location: true, bluetooth: true }
  }

  let location = false
  let bluetooth = false

  // 1) Ubicación (nativa, Android/iOS).
  try {
    const status = await Geolocation.requestPermissions()
    location = status.location === 'granted' || status.coarseLocation === 'granted'
  } catch {
    location = false
  }

  // 2) Notificaciones (Android 13+ e iOS): para que las alertas salgan también en
  //    el panel de notificaciones del sistema y no solo dentro de la app. Se pide
  //    en secuencia para que los diálogos del sistema no se pisen, y si se niega
  //    no impide usar la app.
  await ensureNotificationPermission()

  // 3) Bluetooth: permisos de escaneo/conexión (plugin oficial) y
  //    advertise/connect (plugin propio), más el radio encendido.
  try {
    await BleClient.initialize()

    let enabled = true
    try {
      enabled = await BleClient.isEnabled()
    } catch {
      enabled = true
    }

    if (!enabled) {
      try {
        await BleClient.requestEnable()
      } catch {
        /* iOS no permite activarlo desde la app */
      }
      await delay(700)
      try {
        enabled = await BleClient.isEnabled()
      } catch {
        enabled = true
      }
    }

    let granted = false
    try {
      granted = (await SosBeacon.requestPermissions()).granted
    } catch {
      granted = false
    }

    // Android 13+: permiso para registrar la red del nodo como sugerencia
    // (unión automática). Best-effort y SIN bloquear el arranque: si sale un
    // diálogo y el teléfono está bloqueado, la app sigue funcionando.
    void SosBeacon.requestWifiPermission().catch(() => {})

    // Notificaciones del servicio en segundo plano (best-effort).
    void SosBeacon.requestNotificationPermission().catch(() => {})

    bluetooth = enabled && granted
  } catch {
    bluetooth = false
  }

  const ok = location && bluetooth
  return {
    ok,
    location,
    bluetooth,
    error: ok ? undefined : 'La app necesita ubicación y Bluetooth activos para funcionar.',
  }
}

export async function openAppSettings(): Promise<void> {
  try {
    await BleClient.openAppSettings()
  } catch {
    /* noop */
  }
}
