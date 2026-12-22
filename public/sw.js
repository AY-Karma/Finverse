// Finverse offline shell. The installed app opens without a connection and shows its saved workspace;
// market data (/api) always goes to the network and is never cached here.
const CACHE = 'finverse-shell-v1'
const SHELL = '/app'
const MAX_ASSETS = 80
// On a connection that is up but barely moving, the saved app opens after this long.
const SHELL_WAIT_MS = 4000

/** Build files named by an app page: its entry, first screen and styles. */
function shellAssets(html) {
  return [...new Set(html.match(/\/assets\/[\w.-]+/g) || [])]
}

/** A deploy removes old build files and the host answers with the app page instead; that must never be kept as a script. */
function isBuildFile(response) {
  return response.ok && !(response.headers.get('Content-Type') || '').includes('text/html')
}

/** Saves the app page together with the files it needs, so it opens offline even if the browser never ran it through here. */
async function saveShell(response) {
  const cache = await caches.open(CACHE)
  const assets = shellAssets(await response.clone().text())
  const complete = await Promise.all(assets.map(async (path) => {
    if (await cache.match(path)) return true
    const asset = await fetch(path).catch(() => null)
    if (!asset || !isBuildFile(asset)) return false
    await cache.put(path, asset)
    return true
  }))
  // A new release that only partly downloaded must not replace a saved app that works.
  if (complete.includes(false) && await cache.match(SHELL)) return
  await cache.put(SHELL, response)
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetch(SHELL).then((response) => {
    if (!response.ok) throw new Error('The app page is unavailable.')
    return saveShell(response)
  }))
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
  // Hashed files from older deploys pile up; drop the oldest beyond the cap, but never what the saved app opens with.
  const shell = await cache.match(SHELL)
  const needed = new Set([SHELL, ...(shell ? shellAssets(await shell.text()) : [])])
  const keys = await cache.keys()
  const spare = keys.filter((key) => !needed.has(new URL(key.url).pathname))
  await Promise.all(spare.slice(0, Math.max(0, keys.length - MAX_ASSETS)).map((key) => cache.delete(key)))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // Network first, so a new deploy is used at once; the saved shell answers when offline, too slow or failing.
    const network = fetch(request)
    event.waitUntil(network.then((response) => response.ok ? saveShell(response.clone()) : undefined).catch(() => {}))
    event.respondWith(caches.match(SHELL).then((saved) => {
      if (!saved) return network
      return Promise.race([
        network.then((response) => response.status >= 500 ? saved : response, () => saved),
        new Promise((resolve) => { setTimeout(() => resolve(saved), SHELL_WAIT_MS) }),
      ])
    }))
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    // Build files are content-hashed and never change: cache first.
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (isBuildFile(response)) { const copy = response.clone(); event.waitUntil(remember(request, copy)) }
      return response
    })))
  }
})
