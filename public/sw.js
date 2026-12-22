// Finverse offline shell. The installed app opens without a connection and shows its saved workspace;
// market data (/api) always goes to the network and is never cached here.
const CACHE = 'finverse-shell-v1'
const SHELL = '/app'
const MAX_ASSETS = 80

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()))
})

async function remember(request, response) {
  const cache = await caches.open(CACHE)
  await cache.put(request, response)
  // Hashed files from older deploys pile up; drop the oldest beyond the cap.
  // The app page itself stays: without it nothing opens offline.
  const keys = (await cache.keys()).filter((key) => new URL(key.url).pathname !== SHELL)
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ASSETS)).map((key) => cache.delete(key)))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // Network first, so a new deploy is used at once; the cached shell answers only when offline.
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((cache) => cache.put(SHELL, copy))) }
      return response
    }).catch(() => caches.match(SHELL)))
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    // Build files are content-hashed and never change: cache first.
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); event.waitUntil(remember(request, copy)) }
      return response
    })))
  }
})
