import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequestBudget, readBoundedText, visitorOf } from '../api/_requestBudget'
import { createHistoryHandler } from '../api/history'
import { createNewsHandler } from '../api/news'
import { createNseListingsHandler } from '../api/nseListings'
import { createQuoteHandler } from '../api/quotes'
import { createWeekPositioningHandler } from '../api/weekPositioning'

afterEach(() => vi.useRealTimers())

/** A provider that never answers. */
const stalled = (() => new Promise<Response>(() => {})) as unknown as typeof fetch

describe('public API budgets', () => {
  it('chooses the successful cache lifetime after the provider result is loaded', async () => {
    let now = 0, ttl = 300_000, partial = true
    const budget = createRequestBudget(() => now)
    const lifetime = vi.fn(() => ttl)
    const load = vi.fn(async () => {
      ttl = partial ? 15_000 : 300_000
      return Response.json({ partial })
    })
    expect(await (await budget('events', lifetime, load)).json()).toEqual({ partial: true })
    now = 14_999
    await budget('events', lifetime, load)
    expect(load).toHaveBeenCalledTimes(1)
    expect(lifetime).toHaveBeenCalledTimes(1)
    now = 15_000; partial = false
    expect(await (await budget('events', lifetime, load)).json()).toEqual({ partial: false })
    now += 20_000
    await budget('events', lifetime, load)
    expect(load).toHaveBeenCalledTimes(2)
    expect(lifetime).toHaveBeenCalledTimes(2)
  })

  it('shrinks the edge lifetime of a replayed response to what is left of the local cache', async () => {
    let at = 1_000_000
    const budget = createRequestBudget(() => at)
    const load = vi.fn(async () => new Response('ok', { headers: { 'Vercel-CDN-Cache-Control': 'public, s-maxage=1800, must-revalidate', 'Cache-Control': 'no-store' } }))
    const first = await budget('trend', 3_600_000, load)
    expect(first.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=1800, must-revalidate')
    at += 2_700_000 // 45 minutes later: the edge copy has expired but the local cache still has 15 minutes
    const replay = await budget('trend', 3_600_000, load)
    expect(load).toHaveBeenCalledOnce()
    expect(replay.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=900, must-revalidate')
    expect(replay.headers.get('cache-control')).toBe('no-store')
    at += 899_000
    expect((await budget('trend', 3_600_000, load)).headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=1, must-revalidate')
  })

  it('returns a bounded deadline response even if a provider ignores cancellation', async () => {
    vi.useFakeTimers()
    const budget = createRequestBudget()
    let signal!: AbortSignal
    const response = budget('test', 1000, (requestSignal) => { signal = requestSignal; return new Promise<Response>(() => {}) })
    await vi.advanceTimersByTimeAsync(9000)
    expect(signal.aborted).toBe(true)
    expect((await response).status).toBe(502)
  })

  it('caps streaming bodies without trusting Content-Length', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(6)); controller.enqueue(new Uint8Array(6)) },
      cancel() { cancelled = true },
    })
    await expect(readBoundedText(new Response(body), 10, new AbortController().signal)).rejects.toThrow('too large')
    expect(cancelled).toBe(true)
  })

  it('serves cached and in-flight responses without spending the provider budget', async () => {
    const budget = createRequestBudget(() => 0)
    const load = vi.fn(async () => Response.json({ ok: true }))
    const statuses = await Promise.all(Array.from({ length: 700 }, () => budget('shared', 1000, load).then((response) => response.status)))
    for (let i = 0; i < 700; i++) statuses.push((await budget('shared', 1000, load)).status)
    expect(statuses.every((status) => status === 200)).toBe(true)
    expect(load).toHaveBeenCalledOnce()
  })

  it('limits provider calls per window and admits them again after reset', async () => {
    let now = 0
    const budget = createRequestBudget(() => now)
    const load = vi.fn(async () => Response.json({ ok: true }))
    for (let i = 0; i < 600; i++) expect((await budget(`key-${i}`, 1, load)).status).toBe(200)
    expect((await budget('key-600', 1, load)).status).toBe(429)
    expect(load).toHaveBeenCalledTimes(600)
    now = 60_000
    expect((await budget('key-600', 1, load)).status).toBe(200)
  })

  const from = (address: string, path = '/') => new Request(`https://finverse.test${path}`, { headers: { 'x-vercel-forwarded-for': address } })

  it('limits one visitor without spending the allowance of others', async () => {
    let now = 0
    const budget = createRequestBudget(() => now)
    const load = vi.fn(async () => Response.json({ ok: true }))
    const call = (key: string, address: string) => budget(key, 1, load, from(address)).then((response) => response.status)
    for (let i = 0; i < 300; i++) expect(await call(`a-${i}`, '203.0.113.1')).toBe(200)
    // Far more refused calls than the shared window holds.
    for (let i = 0; i < 700; i++) expect(await call(`over-${i}`, '203.0.113.1')).toBe(429)
    expect(load).toHaveBeenCalledTimes(300)
    expect(await call('b', '203.0.113.2')).toBe(200)
    now = 60_000
    expect(await call('a-again', '203.0.113.1')).toBe(200)
  })

  it('frees a visitor for more calls once their open ones finish', async () => {
    const budget = createRequestBudget(() => 0)
    const finish: (() => void)[] = []
    const slow = () => new Promise<Response>((resolve) => finish.push(() => resolve(Response.json({ ok: true }))))
    const open = Array.from({ length: 12 }, (_, i) => budget(`slow-${i}`, 1000, slow, from('203.0.113.1')))
    expect((await budget('one-more', 1000, slow, from('203.0.113.1'))).status).toBe(429)
    const other = budget('other', 1000, slow, from('203.0.113.2'))
    finish.forEach((done) => done())
    expect((await other).status).toBe(200)
    await Promise.all(open)
    expect((await budget('after', 1000, async () => Response.json({ ok: true }), from('203.0.113.1'))).status).toBe(200)
  })

  it('identifies an IPv6 visitor by their /64 and ignores headers a visitor can set', () => {
    expect(visitorOf(from('2001:0db8:1:2:aaaa::1'))).toBe('2001:db8:1:2')
    expect(visitorOf(from('2001:db8:1:2:bbbb:0:0:9'))).toBe('2001:db8:1:2')
    expect(visitorOf(from('2001:db8::9'))).toBe('2001:db8:0:0')
    expect(visitorOf(from('203.0.113.1'))).toBe('203.0.113.1')
    expect(visitorOf(new Request('https://finverse.test/', { headers: { 'x-forwarded-for': '203.0.113.1' } }))).toBeNull()
  })

  it.each([
    ['quotes', () => createQuoteHandler({ fetcher: stalled }), (i: number) => `/api/quotes?symbols=T${i}.NS`],
    ['history', () => createHistoryHandler({ fetcher: stalled }), (i: number) => `/api/history?symbol=T${i}.NS&from=2026-01-01&to=2026-02-01`],
    ['news', () => createNewsHandler({ fetcher: stalled, resolveQuery: async (query) => query }), (i: number) => `/api/news?source=search&q=company${i}`],
    ['listings', () => createNseListingsHandler({ fetcher: stalled }), (i: number) => `/api/nseListings?q=company${i}`],
    ['positioning', () => createWeekPositioningHandler({ fetcher: stalled, now: () => Date.parse('2026-12-01T00:00:00Z') }), (i: number) => `/api/weekPositioning?from=2026-10-01&through=2026-10-${String(i + 1).padStart(2, '0')}`],
  ])('keeps %s open to others while one visitor holds slow calls', async (_name, create, path) => {
    vi.useFakeTimers()
    const handler = create()
    const calls = Array.from({ length: 13 }, (_, i) => handler(from('203.0.113.1', path(i))))
    const other = handler(from('203.0.113.2', path(20)))
    expect((await calls[12]).status).toBe(429)
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await other).status).not.toBe(429)
    expect((await calls[0]).status).not.toBe(429)
    await Promise.all(calls)
  })
})
