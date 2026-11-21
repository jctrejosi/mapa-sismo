import React from 'react'
import ReactDOM from 'react-dom/client'
import ConsentGate from './components/ConsentGate'
import './index.css'
import './sismico.css'
import favicon from '../assets/favicon.png'

// Favicon del sitio (desde assets/favicon.png)
const favLink = document.querySelector<HTMLLinkElement>("link[rel='icon']") ?? document.createElement('link')
favLink.rel = 'icon'
favLink.type = 'image/png'
favLink.href = favicon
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

// La app se carga de forma diferida: su código (y el del store, que al cargarse registra la visita y
// abre la conexión de eventos) NO se ejecuta hasta que la persona acepta los términos.
const App = React.lazy(() => import('./App'))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* Sin aceptar los términos (Ley 1581) la app no se monta: no se carga nada ni se piden permisos. */}
    <ConsentGate>
      <React.Suspense fallback={null}>
        <App />
      </React.Suspense>
    </ConsentGate>
  </React.StrictMode>,
)
