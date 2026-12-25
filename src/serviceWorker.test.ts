import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'

const ORIGIN = 'https://finverse.test'
const RELEASE = '/assets/release-a.json'
/** The app page always names its release's file list; the landing page does not. */
const page = (...assets: string[]) => landing(...assets, ...(assets.some((path) => path.includes('/release-')) ? [] : [RELEASE]))
const landing = (...assets: string[]) => new Response(assets.map((path) => `<script src="${path}"></script>`).join(''), { headers: { 'Content-Type': 'text/html' } })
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

async function dispatch(type: string, request?: { url: string; method: string; mode: string; cache?: string }) {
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
  expect([...store.keys()].sort()).toEqual(['/app', '/assets/index-a.css', '/assets/index-a.js', RELEASE])
  network.mockRejectedValue(new TypeError('offline'))
  expect(await (await open()).response!.text()).toContain('/assets/index-a.js')
  expect(await (await asset('/assets/index-a.js')).response!.text()).toBe('code')
})

it('opens the saved app at once and keeps a new release for the next launch', async () => {
  store.set('/app', page('/assets/saved.js'))
  let answer = (_response: Response) => {}
  network.mockImplementation((request: string | { url: string }) => typeof request === 'string' ? Promise.resolve(script()) : new Promise((resolve) => { answer = resolve }))
  const launch = await open()
  expect(await launch.response!.text()).toContain('saved.js')
  answer(page('/assets/new.js'))
  await launch.done()
  expect(store.has('/assets/new.js')).toBe(true)
  expect(await (await open()).response!.text()).toContain('new.js')
})

it('asks again for a new release when the browser cancels the request of a page it opened from the saved copy', async () => {
  store.set('/app', page('/assets/saved.js'))
  network.mockImplementation(async (request: string | { url: string }) => {
    if (typeof request !== 'string') throw new TypeError('The request was cancelled before fetch() settled.')
    return request === '/app' ? page('/assets/new.js') : script()
  })
  const launch = await open()
  expect(await launch.response!.text()).toContain('saved.js')
  await launch.done()
  expect(await store.get('/app')!.clone().text()).toContain('new.js')
})

it('saves every screen a release lists before switching to it, and keeps the working copy otherwise', async () => {
  const release = '/assets/release-b.json'
  store.set('/app', page('/assets/saved.js'))
  let screen = new Response('gone', { status: 404 })
  network.mockImplementation(async (request: string | { url: string }) => {
    if (typeof request !== 'string') return page('/assets/new.js', release)
    if (request === release) return new Response(JSON.stringify(['/assets/new.js', '/assets/Monitor-b.js']), { headers: { 'Content-Type': 'application/json' } })
    return request === '/assets/Monitor-b.js' ? screen.clone() : script()
  })
  await (await open()).done()
  expect(await store.get('/app')!.clone().text()).toContain('saved.js')
  screen = script('monitor')
  await (await open()).done()
  expect(await store.get('/app')!.clone().text()).toContain('new.js')
  expect(await store.get('/assets/Monitor-b.js')!.clone().text()).toBe('monitor')
})

it.each([
  ['a host failure', () => new Response('down', { status: 503 })],
  ['a Wi-Fi sign-in page', () => new Response('<h1>Sign in to continue</h1>', { headers: { 'Content-Type': 'text/html' } })],
])('never replaces the saved app with %s', async (_label, answer) => {
  store.set('/app', page('/assets/saved.js'))
  network.mockImplementation(async () => answer())
  const launch = await open()
  expect(await launch.response!.text()).toContain('saved.js')
  await launch.done()
  expect(await store.get('/app')!.clone().text()).toContain('saved.js')
})

it.each(['/', '/welcome'])('saves the app, never the landing page, when %s is opened', async (path) => {
  store.set('/app', page('/assets/saved.js'))
  network.mockImplementation(async (request: string | { url: string }) => typeof request !== 'string' ? landing('/assets/new.js') : request === '/app' ? page('/assets/new.js') : script())
  await (await dispatch('fetch', { url: ORIGIN + path, method: 'GET', mode: 'navigate' })).done()
  expect(await store.get('/app')!.clone().text()).toBe(await page('/assets/new.js').text())
})

it('does not keep a first release that only partly downloaded', async () => {
  network.mockImplementation(async (request: string | { url: string }) => typeof request !== 'string' ? page('/assets/new.js') : new Response('gone', { status: 404 }))
  await (await open()).done()
  expect(store.has('/app')).toBe(false)
})

it('uses the newest version on a reload, unless the network stalls', async () => {
  store.set('/app', page('/assets/saved.js'))
  const reload = () => dispatch('fetch', { url: `${ORIGIN}/app`, method: 'GET', mode: 'navigate', cache: 'no-cache' })
  network.mockImplementation(async (request: string | { url: string }) => typeof request === 'string' ? script() : page('/assets/new.js'))
  expect(await (await reload()).response!.text()).toContain('new.js')
  store.set('/app', page('/assets/saved.js'))
  vi.useFakeTimers()
  network.mockReturnValue(new Promise(() => {}))
  const stalled = reload()
  await vi.advanceTimersByTimeAsync(4_000)
  expect(await (await stalled).response!.text()).toContain('saved.js')
})

it('leaves files opened directly to the network', async () => {
  store.set('/app', page('/assets/saved.js'))
  expect((await dispatch('fetch', { url: `${ORIGIN}/robots.txt`, method: 'GET', mode: 'navigate' })).response).toBeUndefined()
})

it('never keeps the app page under the name of a removed build file', async () => {
  network.mockResolvedValue(page('/assets/new.js'))
  await (await asset('/assets/removed.js')).done()
  expect(store.has('/assets/removed.js')).toBe(false)
})

it('trims old build files but keeps what the saved app opens with', async () => {
  store.set('/app', page('/assets/entry.js'))
  store.set('/assets/entry.js', script())
  for (let index = 0; index < 120; index += 1) store.set(`/assets/old-${index}.js`, script())
  network.mockResolvedValue(script())
  await (await asset('/assets/latest.js')).done()
  expect(store.size).toBe(120)
  expect(['/app', '/assets/entry.js', '/assets/latest.js'].every((path) => store.has(path))).toBe(true)
  expect(store.has('/assets/old-0.js')).toBe(false)
})
