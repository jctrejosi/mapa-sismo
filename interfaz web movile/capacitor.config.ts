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
    // Las imágenes y la API viajan por HTTPS; no se necesita tráfico mixto.
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
  },
}

export default config
