const WINDOW_MS = 60_000
const MAX_ACTIVE = 24
const MAX_REQUESTS_PER_WINDOW = 600
// One visitor may use at most half of either allowance, so nobody can take an endpoint away from everyone else.
// The app itself opens up to 7 history calls at once, and mobile networks put many people behind one address.
const MAX_ACTIVE_PER_VISITOR = 12
const MAX_REQUESTS_PER_VISITOR = 300
const MAX_CACHE_ENTRIES = 128
const MAX_CACHE_BYTES = 16 * 1024 * 1024
const FAILURE_CACHE_MS = 15_000

/** Lets Vercel's CDN share a successful public response; browsers still revalidate through the app's own caches. */
export function cdnCache(seconds: number, staleSeconds = 0): Record<string, string> {
  const expiry = staleSeconds > 0 ? `stale-while-revalidate=${staleSeconds}` : 'must-revalidate'
  return { 'Vercel-CDN-Cache-Control': `public, s-maxage=${Math.max(1, Math.floor(seconds))}, ${expiry}` }
}

interface CachedResponse {
  body: string
  status: number
  headers: [string, string][]
  expiresAt: number
  bytes: number
}

/**
 * The address Vercel saw the request come from; Vercel sets this header itself, so a visitor cannot choose it.
 * An IPv6 user holds a whole /64, so the first four groups identify them. Null off Vercel, where only the shared limits apply.
 */
export function visitorOf(request: Request): string | null {
  const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim().toLowerCase()
  if (!address) return null
  if (!address.includes(':') || address.includes('.')) return address
  const [head, tail] = address.split('::')
  const groups = head ? head.split(':') : []
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : []
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - end.length)).fill('0'), ...end)
  }
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}

/** Warm-instance admission and caching. Deployment-wide limits still belong at the edge. */
export function createRequestBudget(now: () => number = Date.now) {
  const cache = new Map<string, CachedResponse>()
  const pending = new Map<string, Promise<CachedResponse>>()
  let cacheBytes = 0
  let windowStart = now()
  let requests = 0
  const visitorRequests = new Map<string, number>()
  const visitorActive = new Map<string, number>()

  function remove(key: string) {
    cacheBytes -= cache.get(key)?.bytes ?? 0
    cache.delete(key)
  }

  /**
   * A replayed entry keeps its original headers, so its edge lifetime must shrink to what is left of this cache's own:
   * otherwise the CDN could hold a copy for a whole extra window beyond the lifetime the response was built for.
   */
  function restore(entry: CachedResponse): Response {
    const remaining = Math.max(1, Math.ceil((entry.expiresAt - now()) / 1000))
    const headers = entry.headers.map(([name, value]): [string, string] => name.toLowerCase() === 'vercel-cdn-cache-control'
      ? [name, value.replace(/s-maxage=(\d+)/, (_match, seconds) => `s-maxage=${Math.min(Number(seconds), remaining)}`)] : [name, value])
    return new Response(entry.body, { status: entry.status, headers })
  }

  return async (
    key: string,
    successTtlMs: number | (() => number),
    load: (signal: AbortSignal) => Promise<Response>,
    request?: Request,
  ): Promise<Response> => {
    const timestamp = now()
    if (timestamp - windowStart >= WINDOW_MS) {
      windowStart = timestamp
      requests = 0
      visitorRequests.clear()
    }
    const reject = () => new Response(JSON.stringify({ error: 'Request budget exceeded. Try again shortly.' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '60' },
    })
    for (const [storedKey, entry] of cache) {
      if (entry.expiresAt <= timestamp) remove(storedKey)
    }
    const cached = cache.get(key)
    if (cached) return restore(cached)
    const existing = pending.get(key)
    if (existing) return restore(await existing)
    if (pending.size >= MAX_ACTIVE) return reject()
    const visitor = request ? visitorOf(request) : null
    const used = visitor ? visitorRequests.get(visitor) ?? 0 : 0
    const active = visitor ? visitorActive.get(visitor) ?? 0 : 0
    // Checked before the shared count, so a visitor over their own limit does not use up everyone else's.
    if (active >= MAX_ACTIVE_PER_VISITOR || used >= MAX_REQUESTS_PER_VISITOR) return reject()
    // Only provider calls spend the budget; cached and shared in-flight responses are free.
    if (++requests > MAX_REQUESTS_PER_WINDOW) return reject()
    if (visitor) {
      visitorRequests.set(visitor, used + 1)
      visitorActive.set(visitor, active + 1)
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new DOMException('Request deadline exceeded.', 'TimeoutError')), 9_000)
    const task = (async () => {
      let response: Response
      try {
        response = await withAbort(load(controller.signal), controller.signal)
      } catch {
        response = Response.json({ error: 'Provider deadline exceeded or data unavailable.' }, { status: 502 })
      }
      const body = await response.text()
      const ttl = response.ok ? (typeof successTtlMs === 'function' ? successTtlMs() : successTtlMs) : FAILURE_CACHE_MS
      const entry: CachedResponse = {
        body,
        status: response.status,
        headers: [...response.headers.entries()],
        expiresAt: now() + ttl,
        bytes: new TextEncoder().encode(body).byteLength,
      }
      if (entry.bytes <= MAX_CACHE_BYTES) {
        while (cache.size >= MAX_CACHE_ENTRIES || cacheBytes + entry.bytes > MAX_CACHE_BYTES) {
          const first = cache.keys().next().value
          if (first === undefined) break
          remove(first)
        }
        cache.set(key, entry)
        cacheBytes += entry.bytes
      }
      return entry
    })()
    pending.set(key, task)
    try {
      return restore(await task)
    } finally {
      clearTimeout(timeout)
      pending.delete(key)
      if (visitor) {
        const remaining = (visitorActive.get(visitor) ?? 1) - 1
        if (remaining > 0) visitorActive.set(visitor, remaining)
        else visitorActive.delete(visitor)
      }
    }
  }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** Cap bytes while streaming, including chunked responses without Content-Length. */
export async function readBoundedText(response: Response, maximumBytes: number, signal: AbortSignal): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > maximumBytes) {
    await response.body?.cancel()
    throw new Error('Provider response is too large.')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { value, done } = await withAbort(reader.read(), signal)
      if (done) break
      bytes += value.byteLength
      if (bytes > maximumBytes) throw new Error('Provider response is too large.')
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
