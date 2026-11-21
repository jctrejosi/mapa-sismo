/* Service worker de Monitor sísmico.
 *
 * Objetivo: que la app abra aunque no haya red y que lo último que se vio siga
 * visible. NO crea ni reintenta reportes: la cola de envíos sin conexión es
 * otro frente (ver CONTEXTO-PROYECTO.md).
 *
 * Estrategias:
 * - Navegación: red primero; si falla, el index.html guardado.
 * - /assets y /icons (nombres con hash, inmutables): caché primero.
 * - GET /api: red primero con tiempo límite; si falla, la última respuesta
 *   guardada. Esos datos pueden estar desactualizados.
 * - Nunca se tocan: métodos distintos de GET, el stream /api/events (SSE),
 *   peticiones con la contraseña de admin y otros orígenes (mapa, etc.).
 *
 * Al cambiar la lógica, sube VERSION para limpiar las cachés viejas.
 */
const VERSION = 'v4'
const SHELL_CACHE = `monitor-shell-${VERSION}`
const STATIC_CACHE = `monitor-static-${VERSION}`
const API_CACHE = `monitor-api-${VERSION}`
const KNOWN_CACHES = [SHELL_CACHE, STATIC_CACHE, API_CACHE]

const SHELL_URLS = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png']
const API_TIMEOUT_MS = 4000
const API_MAX_ENTRIES = 60

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('monitor-') && !KNOWN_CACHES.includes(name))
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Descarga del APK: la maneja el navegador tal cual. Si se interceptara, la
  // estrategia de navegación guardaría el binario como shell en caché.
  if (url.pathname.startsWith('/apk/')) return
  if (url.pathname === '/api/events') return
  if (request.headers.get('accept') === 'text/event-stream') return
  if (request.headers.has('x-admin-password')) return

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request))
    return
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(cacheFirst(request, STATIC_CACHE))
    return
  }
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstApi(request))
  }
})

async function networkFirstNavigation(request) {
  try {
    const response = await fetch(request)
    if (response.ok) {
      const cache = await caches.open(SHELL_CACHE)
      await cache.put('/', response.clone())
    }
    return response
  } catch {
    const cached = await caches.match('/')
    return cached ?? new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) {
    const cache = await caches.open(cacheName)
    await cache.put(request, response.clone())
  }
  return response
}

function fetchWithTimeout(request, ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer))
}

async function networkFirstApi(request) {
  const cache = await caches.open(API_CACHE)
  const cached = await cache.match(request)
  try {
    // Con copia guardada se limita la espera para mostrarla pronto. Sin copia
    // no hay nada que mostrar, así que se espera a la red todo lo necesario
    // (una conexión lenta no debe convertirse en "sin conexión").
    const response = cached ? await fetchWithTimeout(request, API_TIMEOUT_MS) : await fetch(request)
    if (response.ok) {
      await cache.put(request, response.clone())
      await trimCache(cache, API_MAX_ENTRIES)
    }
    // Un 5xx (proxy o servidor caído) no es un dato: si hay copia guardada se
    // muestra esa, igual que ante un fallo de red.
    if (response.status >= 500 && cached) return cached
    return response
  } catch {
    if (cached) return cached
    return new Response(JSON.stringify({ message: 'Sin conexión' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys()
  const excess = keys.length - maxEntries
  if (excess <= 0) return
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)))
}
