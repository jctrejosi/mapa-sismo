import { Capacitor } from '@capacitor/core'
import { installBleTransport } from './bleTransport'
import { installNodeSos } from './nodeSos'
import { SosBeacon } from './sosNative'
import { getEmergency, onEmergencyStatus, startScan, stopScan } from './sosBeacon'

/**
 * Búsqueda permanente de señales de auxilio.
 *
 * Todo dispositivo con la APK queda escuchando (BLE + red local del nodo) desde
 * el arranque, esté o no en la pantalla del buscador. La única excepción es el
 * dispositivo que está pidiendo ayuda: mientras emite, deja de escuchar y
 * vuelve a hacerlo cuando termina (ACK recibido o detención manual).
 */

let arrancado = false
let offEmergency: (() => void) | null = null

export async function startAutoSeek(): Promise<void> {
  if (arrancado || !Capacitor.isNativePlatform()) {
    console.log(`[seek] skip (arrancado=${arrancado}, nativo=${Capacitor.isNativePlatform()})`)
    return
  }
  arrancado = true
  console.log('[seek] iniciando búsqueda permanente')

  // Canales: BLE (teléfonos cercanos) y la red local del ESP32.
  await installBleTransport().catch((e) => console.log('[seek] BLE no disponible:', e))
  installNodeSos()
  console.log('[seek] transportes registrados')

  const sincronizar = () => {
    const activo = getEmergency().state === 'active'
    console.log(`[seek] sincronizar (activo=${activo})`)
    if (activo) {
      // Quien pide ayuda deja de escuchar (también en segundo plano).
      void stopScan()
      void SosBeacon.stopSeekService().catch(() => {})
    } else {
      void startScan()
      void SosBeacon.startSeekService().catch(() => {})
    }
  }

  sincronizar()
  offEmergency = onEmergencyStatus(sincronizar)
}

/** Sólo para tests/limpieza: apaga la búsqueda permanente. */
export function stopAutoSeek(): void {
  offEmergency?.()
  offEmergency = null
  arrancado = false
}
