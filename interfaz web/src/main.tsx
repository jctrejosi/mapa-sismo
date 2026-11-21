import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import './sismico.css'
import favicon from '../assets/favicon.png'

// Favicon del sitio (desde assets/favicon.png con versión para romper caché de Firefox)
const favLink = document.querySelector<HTMLLinkElement>("link[rel='icon']") ?? document.createElement('link')
favLink.rel = 'icon'
favLink.type = 'image/png'
favLink.href = favicon.startsWith('data:') ? favicon : `${favicon}${favicon.includes('?') ? '&' : '?'}v=sismico3`
document.head.appendChild(favLink)

/**
 * Limpieza de caché al ingresar:
 * - Si el bundle cambió respecto a la última visita (nuevo despliegue),
 *   se limpian las cachés locales de la app y se recarga una sola vez.
 * - Se recarga también al volver con "atrás" (bfcache) para no mostrar una
 *   versión vieja.
 */
try {
  const bundleVersion = import.meta.url
  const prev = localStorage.getItem('cr_bundle_ver')
  if (prev && prev !== bundleVersion) {
    try { localStorage.removeItem('cr_notificaciones') } catch { /* noop */ }
    try { localStorage.removeItem('cr_ciudad') } catch { /* noop */ }
    localStorage.setItem('cr_bundle_ver', bundleVersion)
    if ('caches' in window) {
      caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => { /* noop */ })
    }
    window.location.reload()
  } else {
    localStorage.setItem('cr_bundle_ver', bundleVersion)
  }
} catch { /* noop */ }

window.addEventListener('pageshow', (e) => {
  if (e.persisted) window.location.reload()
})

/**
 * App instalable (PWA): el service worker permite abrir la app sin conexión.
 * Solo en producción y en HTTPS (los navegadores lo exigen, salvo localhost).
 */
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* sin SW la app sigue funcionando */ })
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
