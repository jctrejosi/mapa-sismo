import type { CapacitorConfig } from '@capacitor/cli'

/**
 * Configuración de la APK (Capacitor).
 *
 * Todo el sitio se empaqueta dentro del APK (`webDir`): la app abre sin
 * conexión y solo pide datos a la API (`VITE_API_URL`).
 *
 * El WebView usa `https://localhost` como origen en Android y
 * `capacitor://localhost` en iOS, así que el backend debe tener ambos en
 * `FRONTEND_ORIGIN` para permitir CORS y el stream SSE.
 */
const config: CapacitorConfig = {
  appId: 'xyz.jcti.monitorsismico',
  appName: 'Monitor sísmico',
  webDir: 'dist',
  android: {
    backgroundColor: '#f4f5f7',
    // El nodo de emergencia ESP32 sólo habla HTTP (no tiene internet ni
    // certificado) y el WebView vive en https://localhost. Sin esto, las
    // peticiones a http://192.168.4.1 quedan bloqueadas como tráfico mixto.
    // El APK de producción limita el HTTP en claro al nodo vía
    // android/app/src/main/res/xml/network_security_config.xml.
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // Icono pequeño y color de las notificaciones del sistema (Android).
    LocalNotifications: {
      smallIcon: 'ic_stat_sismico',
      iconColor: '#5B34C9',
    },
  },
}

export default config
