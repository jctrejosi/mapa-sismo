import { registerPlugin } from '@capacitor/core'

export interface PluginListenerHandle {
  remove: () => Promise<void>
}

/**
 * Plugin nativo local "SosBeacon" (ver SosBeaconPlugin.java / SosBeaconPlugin.swift).
 * Anuncia una baliza BLE con el mensaje de auxilio y permite confirmar (ACK)
 * desde el dispositivo cercano.
 */
export interface SosBeaconPlugin {
  startAdvertising(options: { payload: string }): Promise<{ ok: boolean }>
  stopAdvertising(): Promise<{ ok: boolean }>
  requestPermissions(): Promise<{ granted: boolean }>
  /** Android 13+: NEARBY_WIFI_DEVICES, necesario para registrar la red del
   *  nodo como sugerencia (unión automática sin diálogos). */
  requestWifiPermission(): Promise<{ granted: boolean }>
  /**
   * Guarda la red del nodo como sugerencia del sistema (Android 10+): el
   * teléfono se une solo, sin pedir contraseña ni abrir ninguna pantalla.
   */
  addWifiSuggestion(options: { ssid: string; password: string }): Promise<{ ok: boolean; status?: number; motivo?: string }>
  startPowerGesture(): Promise<{ ok: boolean }>
  /** Vibración de la alerta (nativa, no depende de la API del WebView). */
  vibrate(): Promise<void>
  /** Servicio en primer plano: búsqueda permanente en segundo plano. */
  startSeekService(): Promise<void>
  stopSeekService(): Promise<void>
  setSeekForeground(options: { foreground: boolean }): Promise<void>
  /** Android 13+: permiso de notificación para el servicio en segundo plano. */
  requestNotificationPermission(): Promise<{ granted: boolean }>
  stopPowerGesture(): Promise<{ ok: boolean }>
  addListener(
    eventName: 'acknowledged' | 'powerTriple',
    listener: (data: any) => void,
  ): Promise<PluginListenerHandle>
}

export const SosBeacon = registerPlugin<SosBeaconPlugin>('SosBeacon')
