import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

/**
 * Build de la app móvil (Capacitor).
 *
 * `base: './'` genera rutas relativas: dentro del APK el WebView sirve los
 * archivos desde https://localhost, así que las rutas absolutas apuntarían
 * al origen equivocado.
 *
 * La API se toma de `VITE_API_URL` (ver `.env.production`); en desarrollo,
 * si no se define, `/api` se proxya al backend local.
 */
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    assetsInlineLimit: 4096,
    sourcemap: false,
    // El WebView de iOS usa el Safari del propio sistema y la app admite desde
    // iOS 15 (ver IPHONEOS_DEPLOYMENT_TARGET). Sin esto Vite apunta a navegadores
    // más nuevos y el bundle podría no ejecutarse en un iPhone con iOS 15.
    target: 'safari15',
  },
  server: {
    host: '0.0.0.0',
    port: parseInt(process.env.PORT || '8445'),
    strictPort: false,
    proxy: {
      '/api': { target: process.env.API_PROXY_TARGET || 'http://localhost:3000', changeOrigin: true },
      '/uploads': { target: process.env.API_PROXY_TARGET || 'http://localhost:3000', changeOrigin: true },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: parseInt(process.env.PORT || '8445'),
  },
})
