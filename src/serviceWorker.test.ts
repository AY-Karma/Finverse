import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'

const ORIGIN = 'https://finverse.test'
const page = (...assets: string[]) => new Response(assets.map((path) => `<script src="${path}"></script>`).join(''), { headers: { 'Content-Type': 'text/html' } })
const script = (body = 'code') => new Response(body, { headers: { 'Content-Type': 'text/javascript' } })
const pathOf = (key: string | { url: string }) => new URL(typeof key === 'string' ? key : key.url, ORIGIN).pathname

let store: Map<string, Response>
let network: ReturnType<typeof vi.fn>
let listeners: Record<string, (event: unknown) => void>

function cache() {
  return {
    match: async (key: string | { url: string }) => store.get(pathOf(key))?.clone(),
    put: async (key: string | { url: string }, response: Response) => { store.set(pathOf(key), response) },
    keys: async () => [...store.keys()].map((path) => ({ url: ORIGIN + path })),
    delete: async (key: { url: string }) => store.delete(pathOf(key)),
  }
}

async function dispatch(type: string, request?: { url: string; method: string; mode: string }) {
  const waits: Promise<unknown>[] = []
  let response: Promise<Response> | undefined
  listeners[type]({ request, waitUntil: (work: Promise<unknown>) => waits.push(work), respondWith: (value: Promise<Response>) => { response = Promise.resolve(value) } })
  const settled = await response
  return { response: settled, done: async () => { for (let index = 0; index < waits.length; index += 1) await waits[index] } }
}
const open = () => dispatch('fetch', { url: `${ORIGIN}/app/monitor`, method: 'GET', mode: 'navigate' })
const asset = (path: string) => dispatch('fetch', { url: ORIGIN + path, method: 'GET', mode: 'cors' })

beforeEach(() => {
  vi.useRealTimers()
  store = new Map()
  listeners = {}
  network = vi.fn()
  const scope = { location: { origin: ORIGIN }, addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener }, skipWaiting() {}, clients: { claim() {} } }
  const caches = { open: async () => cache(), match: async (key: string) => cache().match(key), keys: async () => [], delete: async () => true }
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(scope, caches, network)
})

it('saves the app page with its build files on install, so the first visit is enough to open offline', async () => {
  network.mockImplementation(async (path: string) => path === '/app' ? page('/assets/index-a.js', '/assets/index-a.css') : script())
  await (await dispatch('install')).done()
  expect([...store.keys()].sort()).toEqual(['/app', '/assets/index-a.css', '/assets/index-a.js'])
  network.mockRejectedValue(new TypeError('offline'))
  expect(await (await open()).response!.text()).toContain('/assets/index-a.js')
  expect(await (await asset('/assets/index-a.js')).response!.text()).toBe('code')
})

it('opens the saved app when the network stalls or the host fails, and the network page otherwise', async () => {
  store.set('/app', page('/assets/saved.js'))
  network.mockImplementation(async (request: string | { url: string }) => typeof request === 'string' ? new Response('gone', { status: 404 }) : page('/assets/new.js'))
  const fresh = await open()
  expect(await fresh.response!.text()).toContain('new.js')
  await fresh.done()
  // The new release could not be downloaded in full, so the working copy stays.
  expect(await store.get('/app')!.clone().text()).toContain('saved.js')
  network.mockResolvedValue(new Response('down', { status: 503 }))
  expect(await (await open()).response!.text()).toContain('saved.js')
  vi.useFakeTimers()
  network.mockReturnValue(new Promise(() => {}))
  const stalled = open()
  await vi.advanceTimersByTimeAsync(4_000)
  expect(await (await stalled).response!.text()).toContain('saved.js')
})

it('never keeps the app page under the name of a removed build file', async () => {
  network.mockResolvedValue(page('/assets/new.js'))
  await (await asset('/assets/removed.js')).done()
  expect(store.has('/assets/removed.js')).toBe(false)
})

it('trims old build files but keeps what the saved app opens with', async () => {
  store.set('/app', page('/assets/entry.js'))
  store.set('/assets/entry.js', script())
  for (let index = 0; index < 80; index += 1) store.set(`/assets/old-${index}.js`, script())
  network.mockResolvedValue(script())
  await (await asset('/assets/latest.js')).done()
  expect(store.size).toBe(80)
  expect(['/app', '/assets/entry.js', '/assets/latest.js'].every((path) => store.has(path))).toBe(true)
  expect(store.has('/assets/old-0.js')).toBe(false)
})
