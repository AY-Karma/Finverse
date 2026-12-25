// Finverse offline shell. The installed app opens from its saved copy at once, with or without a connection, and
// a newer release is downloaded behind it for the next launch. Market data (/api) always goes to the network and is
// never cached here.
const CACHE = 'finverse-shell-v1'
const SHELL = '/app'
// Room for the release in use beside the one that replaces it.
const MAX_ASSETS = 120
const RELEASE_LIST = /\/release-[\w-]+\.json$/
// These answer with the landing page, which must never be saved as the app.
const LANDING_PAGES = ['/', '/index.html', '/welcome']
// A reload asks for the newest version, but on a connection that barely moves the saved app opens after this long.
const RELOAD_WAIT_MS = 4000

/** Build files named by an app page: its entry, first screen, styles and the list of its other screens. */
function shellAssets(html) {
  return [...new Set(html.match(/\/assets\/[\w.-]+/g) || [])]
}

/** A deploy removes old build files and the host answers with the app page instead; that must never be kept as a script. */
function isBuildFile(response) {
  return response.ok && !(response.headers.get('Content-Type') || '').includes('text/html')
}

/** Every build file a release needs. The other screens are named in a hashed list, so an older release keeps its own. */
async function releaseAssets(cache, html) {
  const assets = shellAssets(html)
  const list = assets.find((path) => RELEASE_LIST.test(path))
  const saved = list && await cache.match(list)
  const screens = saved ? await saved.json().catch(() => []) : []
  return [...new Set([...assets, ...screens])]
}

async function saveAssets(cache, paths) {
  const saved = await Promise.all(paths.map(async (path) => {
    if (await cache.match(path)) return true
    const asset = await fetch(path).catch(() => null)
    if (!asset || !isBuildFile(asset)) return false
    await cache.put(path, asset)
    return true
  }))
  return !saved.includes(false)
}

/** Saves a release only when it is complete: a partial one never replaces a copy that works, and never opens by itself. */
async function saveShell(response) {
  const html = await response.clone().text()
  const assets = shellAssets(html)
  // A Wi-Fi sign-in page or a host notice can answer with 200 as well, and the landing page is not the app: only the
  // app page names its release's files.
  if (!response.ok || response.redirected || !assets.some((path) => RELEASE_LIST.test(path))) return
  const cache = await caches.open(CACHE)
  const saved = await cache.match(SHELL)
  const complete = await saveAssets(cache, assets) && await saveAssets(cache, await releaseAssets(cache, html))
  if (!complete || (saved && await saved.text() === html)) return
  await cache.put(SHELL, response)
  await trim(cache)
}

/** Hashed files from older deploys pile up; drop the oldest beyond the cap, but never what the saved app needs. */
async function trim(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_ASSETS) return
  const shell = await cache.match(SHELL)
  const needed = new Set([SHELL, ...(shell ? await releaseAssets(cache, await shell.text()) : [])])
  const spare = keys.filter((key) => !needed.has(new URL(key.url).pathname))
  await Promise.all(spare.slice(0, keys.length - MAX_ASSETS).map((key) => cache.delete(key)))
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
  await trim(cache)
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // A file opened directly (/robots.txt) is not an app page.
    if (/\.\w+$/.test(url.pathname) && url.pathname !== '/index.html') return
    // A reload is how someone asks for the newest version, and how the app recovers from a missing screen file.
    const reload = request.cache === 'reload' || request.cache === 'no-cache'
    const network = fetch(request)
    const release = LANDING_PAGES.includes(url.pathname) ? fetch(SHELL) : network.then((response) => response.clone())
    // Answered from the saved copy, the browser may cancel the page's own request: ask again, or the new release waits a launch.
    event.waitUntil(release.then(saveShell).catch(() => fetch(SHELL).then(saveShell)).catch(() => {}))
    event.respondWith(caches.match(SHELL).then((saved) => {
      if (!saved) return network
      if (!reload) return saved
      return Promise.race([
        network.then((response) => response.status >= 500 ? saved : response, () => saved),
        new Promise((resolve) => { setTimeout(() => resolve(saved), RELOAD_WAIT_MS) }),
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
