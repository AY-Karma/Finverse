import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNewsHandler } from '../api/news'

const passThrough = async (query: string) => query

const STORY = '<rss><channel><item><title>Reliance rises</title><link>https://example.com/story</link></item></channel></rss>'

afterEach(() => vi.useRealTimers())

describe('news API', () => {
  it('caches finished briefing periods for hours but keeps the current period on the five-minute edge cache', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-16T06:00:00Z'))
    const handler = createNewsHandler({ fetcher: vi.fn(async () => new Response(STORY)) })
    const briefing = (through: string) => handler(new Request(`http://localhost/api/news?source=briefing&topic=india&from=2026-11-09&through=${through}`))
    const finished = await briefing('2026-11-15')
    expect(finished.headers.get('Cache-Control')).toBe('public, max-age=3600')
    expect(finished.headers.get('Vercel-CDN-Cache-Control')).toBe('public, s-maxage=21600, stale-while-revalidate=86400')
    const current = await briefing('2026-11-16')
    expect(current.headers.get('Cache-Control')).toBe('no-store')
    expect(current.headers.get('Vercel-CDN-Cache-Control')).toBe('public, s-maxage=300, must-revalidate')
  })
  it('hedges a slow company provider after 500ms and cancels the losing request', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn<typeof fetch>((url, options) => {
      if (url.toString().includes('bing.com')) return Promise.resolve(new Response(STORY))
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true })
      })
    })
    const pending = createNewsHandler({ fetcher, resolveQuery: passThrough })(new Request('http://localhost/api/news?source=search&q=RELIANCE'))

    await vi.advanceTimersByTimeAsync(499)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect((await pending).status).toBe(200)
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })

  it('fetches company news on the server and falls back when the first provider fails', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response(STORY, { status: 200 }))
    const response = await createNewsHandler({ fetcher, resolveQuery: passThrough })(new Request('http://localhost/api/news?source=search&q=RELIANCE'))

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('Reliance rises')
    expect(fetcher.mock.calls[0][0].toString()).toContain('news.google.com/rss/search')
    expect(fetcher.mock.calls[1][0].toString()).toContain('bing.com/news/search')
    expect(new URL(fetcher.mock.calls[0][0].toString()).searchParams.get('q')).toBe('RELIANCE stock India when:14d')
    expect(new URL(fetcher.mock.calls[0][0].toString()).searchParams.get('gl')).toBe('IN')
  })

  it.each([
    { region: 'US', locale: 'en-US', company: 'Apple', suffix: 'stock United States' },
  ])('uses the $region market for holding searches and provider fallback', async ({ region, locale, company, suffix }) => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response(STORY))
    const response = await createNewsHandler({ fetcher, resolveQuery: passThrough })(new Request(`http://localhost/api/news?source=search&q=${company}&region=${region}`))
    const google = new URL(fetcher.mock.calls[0][0].toString())
    const bing = new URL(fetcher.mock.calls[1][0].toString())

    expect(response.status).toBe(200)
    expect(google.searchParams.get('q')).toBe(`${company} ${suffix} when:14d`)
    expect(google.searchParams.get('hl')).toBe(locale)
    expect(google.searchParams.get('gl')).toBe(region)
    expect(google.searchParams.get('ceid')).toBe(`${region}:en`)
    expect(bing.searchParams.get('q')).toBe(`${company} ${suffix}`)
    expect(bing.searchParams.get('mkt')).toBe(locale)
  })

  it.each(['DE', 'US%2CIN'])('rejects unsupported region %s before contacting a provider', async (region) => {
    const fetcher = vi.fn<typeof fetch>()
    const response = await createNewsHandler({ fetcher, resolveQuery: passThrough })(new Request(`http://localhost/api/news?source=search&q=Apple&region=${region}`))
    expect(response.status).toBe(400)
    expect(await response.text()).toBe('Invalid news region.')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects arbitrary upstream URLs', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const response = await createNewsHandler({ fetcher, resolveQuery: passThrough })(new Request('http://localhost/api/news?source=https://example.com/private'))

    expect(response.status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('coalesces simultaneous feed requests and briefly caches provider failures', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }))
    const handler = createNewsHandler({ fetcher, resolveQuery: passThrough })
    const request = () => new Request('http://localhost/api/news?source=wire-et')
    const responses = await Promise.all(Array.from({ length: 20 }, () => handler(request())))
    expect(responses.every((response) => response.status === 502)).toBe(true)
    await handler(request())
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('rejects excessive distinct concurrent requests before upstream work', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const fetcher = vi.fn<typeof fetch>(async () => {
      await gate
      return new Response(STORY)
    })
    const handler = createNewsHandler({ fetcher, resolveQuery: passThrough })
    const pending = Array.from({ length: 20 }, (_, index) => handler(
      new Request(`http://localhost/api/news?source=search&q=S${index}`),
    ))
    release()
    const responses = await Promise.all(pending)
    expect(responses.some((response) => response.status === 429)).toBe(true)
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(8)
    expect(responses.find((response) => response.status === 429)?.headers.get('retry-after')).toBeTruthy()
  })

  it.each([
    'topic=policy&from=2026-02-30&through=2026-03-04',
    'topic=policy&from=2026-09-01&through=2026-11-06',
    'topic=https://private.test&from=2026-11-01&through=2026-11-06',
  ])('rejects invalid or unbounded briefing requests: %s', async (query) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-06T10:00:00Z'))
    const fetcher = vi.fn<typeof fetch>()
    expect((await createNewsHandler({ fetcher, resolveQuery: passThrough })(new Request(`http://localhost/api/news?source=briefing&${query}`))).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
  })

})
