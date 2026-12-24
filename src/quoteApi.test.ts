import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createQuoteHandler, yahooSnapshotExpiry } from '../api/quotes'

const NOW = Date.parse('2026-08-25T06:00:00Z')
const state = vi.hoisted(() => ({ resolveSymbol: vi.fn<(symbol: string) => Promise<string | null>>() }))
vi.mock('../api/_nseSymbolChanges', () => ({ createNseSymbolResolver: () => state.resolveSymbol }))

beforeEach(() => { state.resolveSymbol.mockReset().mockResolvedValue(null) })

function yahooResponse(symbol = 'RELIANCE.NS', price = 1309.8, marketTime = 1787564702) {
  return Response.json({
    spark: {
      result: [
        {
          symbol,
          response: [
            {
              meta: {
                regularMarketPrice: price,
                chartPreviousClose: 1316,
                regularMarketTime: marketTime,
              },
            },
          ],
        },
      ],
      error: null,
    },
  })
}

function yahooBatchResponse(symbols: string[], marketTime = 1787564702) {
  return Response.json({ spark: { result: symbols.map((symbol) => ({ symbol, response: [{ meta: {
    regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: marketTime,
  } }] })) } })
}

describe('GET /api/quotes', () => {
  it.each([1e20, NOW / 1000 + 3600])('isolates a provider timestamp anomaly (%s) without losing healthy batch members', async (invalidTime) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ spark: { result: [
      { symbol: 'AAPL', response: [{ meta: { regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: invalidTime } }] },
      { symbol: 'MSFT', response: [{ meta: { regularMarketPrice: 200, chartPreviousClose: 198, regularMarketTime: NOW / 1000 } }] },
    ] } }))
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request('http://localhost/api/quotes?symbols=AAPL,MSFT'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.quotes).toEqual([expect.objectContaining({ symbol: 'MSFT', price: 200, marketTime: new Date(NOW).toISOString() })])
    expect(body.errors).toEqual([{ symbol: 'AAPL', message: 'No quote returned by the provider.' }])
  })

  it.each([25])('splits %i public quote symbols into Yahoo requests of at most twenty', async (count) => {
    const symbols = Array.from({ length: count }, (_, index) => `S${String(index).padStart(2, '0')}.NS`)
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input))
      expect(url.pathname).toContain('/finance/spark')
      return yahooBatchResponse(url.searchParams.get('symbols')!.split(','))
    })
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request(`http://localhost/api/quotes?${new URLSearchParams({ symbols: symbols.join(',') })}`))
    const body = await response.json()
    const chunks = fetcher.mock.calls.map(([input]) => new URL(String(input)).searchParams.get('symbols')!.split(','))
    expect(chunks.map((chunk) => chunk.length)).toEqual([20, count - 20])
    expect(chunks.flat()).toEqual(symbols)
    expect(body.quotes).toHaveLength(count)
    expect(body.quotes.every((quote: { source: string }) => quote.source === 'yahoo')).toBe(true)
    expect(body.errors).toEqual([])
    expect(state.resolveSymbol).not.toHaveBeenCalled()
  })

  it('returns healthy chunks promptly and recovers a separately targeted missing chunk through NSE', async () => {
    const symbols = Array.from({ length: 25 }, (_, index) => `S${String(index).padStart(2, '0')}.NS`)
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input))
      if (url.pathname.includes('/finance/spark')) {
        const chunk = url.searchParams.get('symbols')!.split(',')
        return chunk.includes('S20.NS') ? new Response('', { status: 503 }) : yahooBatchResponse(chunk)
      }
      return new Response('SYMBOL,SERIES,DATE1,PREV_CLOSE,CLOSE_PRICE\n' + symbols.map((symbol) => `${symbol.slice(0, -3)},EQ,24-Aug-2026,190,200`).join('\n'))
    })
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request(`http://localhost/api/quotes?${new URLSearchParams({ symbols: symbols.join(',') })}`))
    const body = await response.json()
    expect(body.provider).toBe('yahoo-unofficial')
    expect(body.quotes).toHaveLength(20)
    expect(body.quotes.slice(0, 20).every((quote: { source: string; price: number }) => quote.source === 'yahoo' && quote.price === 100)).toBe(true)
    expect(body.errors.map((error: { symbol: string }) => error.symbol)).toEqual(symbols.slice(20))
    expect(state.resolveSymbol).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(2)
    const recovered = await handler(new Request(`http://localhost/api/quotes?${new URLSearchParams({ symbols: symbols.slice(20).join(',') })}`))
    const recoveredBody = await recovered.json()
    expect(recoveredBody.quotes).toHaveLength(5)
    expect(recoveredBody.quotes.every((quote: { source: string; price: number }) => quote.source === 'nse-close' && quote.price === 200)).toBe(true)
    expect(state.resolveSymbol.mock.calls.map(([symbol]) => symbol)).toEqual(symbols.slice(20))
    expect(recoveredBody.errors).toEqual([])
  })

  it('reuses a recent batch but fetches a new provider response after four seconds, just under the 5s polling beat', async () => {
    let now = NOW
    const fetcher = vi.fn<typeof fetch>(async () => yahooResponse())
    const handler = createQuoteHandler({ fetcher, now: () => now })
    const request = () => handler(new Request('http://localhost/api/quotes?symbols=RELIANCE.NS'))
    await request()
    now += 3_999
    await request()
    expect(fetcher).toHaveBeenCalledTimes(1)
    now += 1
    await request()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('shares NSE quotes for a minute while the market is shut, but not into the next open', async () => {
    const closedAt = Date.parse('2026-08-25T10:00:00Z') / 1000
    const fetcher = vi.fn<typeof fetch>(async (url) => yahooBatchResponse(new URL(String(url)).searchParams.get('symbols')!.split(','), closedAt))
    let now = Date.parse('2026-08-25T11:00:00Z')
    const handler = createQuoteHandler({ fetcher, now: () => now })
    const request = (symbols = 'RELIANCE.NS') => handler(new Request(`http://localhost/api/quotes?symbols=${symbols}`))
    expect((await request()).headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=60, must-revalidate')
    now += 59_999
    await request()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect((await request('^NSEI,TCS.NS')).headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=60, must-revalidate')
    expect((await request('^GSPC,^NSEI')).headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=4, must-revalidate')
    expect((await request('AAPL')).headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=4, must-revalidate')
    now = Date.parse('2026-08-26T03:44:30Z')
    expect((await request('TCS.NS')).headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=4, must-revalidate')
  })

  it('returns normalized quotes with the provider market timestamp', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => yahooResponse())
    const handler = createQuoteHandler({ fetcher, now: () => NOW })

    const response = await handler(
      new Request('http://localhost/api/quotes?symbols=RELIANCE.NS'),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=4, must-revalidate')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('symbols=RELIANCE.NS')
    expect(state.resolveSymbol).not.toHaveBeenCalled()
    await expect(response.json()).resolves.toEqual({
      provider: 'yahoo-unofficial',
      fetchedAt: new Date(NOW).toISOString(),
      quotes: [
        {
          symbol: 'RELIANCE.NS',
          price: 1309.8,
          previousClose: 1316,
          change: -6.2,
          changePct: expect.closeTo(-0.4711246201),
          marketTime: new Date(1787564702 * 1000).toISOString(),
          source: 'yahoo',
        },
      ],
      errors: [],
    })
  })

  it('replaces a frozen NSE quote with a current official close', async () => {
    const oldTime = Date.parse('2026-07-16T10:00:00Z') / 1000
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).includes('/finance/spark') ? yahooResponse('RELIANCE.NS', 1200, oldTime) : new Response(
      'SYMBOL,SERIES,DATE1,PREV_CLOSE,CLOSE_PRICE\nRELIANCE,EQ,24-Aug-2026,1300,1320\n',
    ))
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request('http://localhost/api/quotes?symbols=RELIANCE.NS'))
    const body = await response.json()
    expect(body.quotes).toEqual([expect.objectContaining({ symbol: 'RELIANCE.NS', price: 1320, marketTime: '2026-08-24T10:00:00.000Z', source: 'nse-close' })])
    expect(body.errors).toEqual([])
  })

  it('withholds frozen NSE quotes when neither source provides the last completed session', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).includes('/finance/spark')
      ? yahooResponse('SUSPENDED.NS', 1200, Date.parse('2026-07-16T10:00:00Z') / 1000)
      : new Response('SYMBOL,SERIES,DATE1,PREV_CLOSE,CLOSE_PRICE\nSUSPENDED,EQ,16-Jul-2026,1300,1320\n'))
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request('http://localhost/api/quotes?symbols=SUSPENDED.NS'))
    const body = await response.json()
    expect(response.status).toBe(502)
    expect(body.quotes).toEqual([])
    expect(body.errors).toEqual([{ symbol: 'SUSPENDED.NS', message: 'The provider quote is older than the last completed NSE session (2026-08-24).' }])
  })

  it.each(['yahoo', 'nse-close'])('recovers a verified NSE rename through %s while preserving the requested symbol', async (source) => {
    state.resolveSymbol.mockImplementation(async (symbol) => symbol === 'TATAMOTORS.NS' ? 'TMPV.NS' : null)
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input))
      if (url.pathname.includes('/finance/spark')) {
        if (url.searchParams.get('symbols') === 'TMPV.NS') return source === 'yahoo' ? yahooResponse('TMPV.NS', 350) : new Response('', { status: 404 })
        return yahooResponse()
      }
      return new Response('SYMBOL,SERIES,DATE1,PREV_CLOSE,CLOSE_PRICE\nTMPV,EQ,24-Aug-2026,340,350\n')
    })
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request('http://localhost/api/quotes?symbols=TATAMOTORS.NS'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.quotes).toEqual([
      expect.objectContaining({ symbol: 'TATAMOTORS.NS', resolvedSymbol: 'TMPV.NS', price: 350, source }),
    ])
    expect(body.errors).toEqual([])
  })

  it('retains healthy quotes when missing-symbol recovery cannot reach its reference', async () => {
    state.resolveSymbol.mockRejectedValue(new Error('Reference unavailable'))
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).includes('/finance/spark') ? yahooResponse() : new Response('', { status: 404 }))
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request('http://localhost/api/quotes?symbols=UNKNOWN.NS,RELIANCE.NS'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.quotes).toEqual([expect.objectContaining({ symbol: 'RELIANCE.NS', price: 1309.8, source: 'yahoo' })])
    expect(body.errors).toEqual([{ symbol: 'UNKNOWN.NS', message: 'No quote returned by the provider.' }])
  })

  it('uses the official NSE close when Yahoo is unavailable', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE\n' +
            'RELIANCE, EQ, 24-Aug-2026, 1316.00, 1310.00, 1320.00, 1302.40, 1309.80, 1309.80\n',
          { status: 200, headers: { 'content-type': 'text/csv' } },
        ),
      )
    const handler = createQuoteHandler({ fetcher, now: () => NOW })

    const response = await handler(
      new Request('http://localhost/api/quotes?symbols=RELIANCE.NS'),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.quotes).toEqual([
      {
        symbol: 'RELIANCE.NS',
        price: 1309.8,
        previousClose: 1316,
        change: -6.2,
        changePct: expect.closeTo(-0.4711246201),
        marketTime: '2026-08-24T10:00:00.000Z',
        source: 'nse-close',
      },
    ])
  })

  it('bounds stalled recovery when no live batch member is usable', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    state.resolveSymbol.mockReturnValue(new Promise(() => {}))
    const fetcher = vi.fn<typeof fetch>(async (input) => new Response('', { status: String(input).includes('/finance/spark') ? 503 : 404 }))
    try {
      const handler = createQuoteHandler({ fetcher, now: () => NOW })
      let response: Response | undefined
      const pending = handler(new Request('http://localhost/api/quotes?symbols=UNKNOWN.NS')).then((value) => { response = value; return value })
      await vi.advanceTimersByTimeAsync(7_999)
      expect(response).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      await pending
      if (!response) throw new Error('The bounded recovery did not return.')
      expect(response.status).toBe(502)
      expect(await response.json()).toMatchObject({ quotes: [], errors: [{ symbol: 'UNKNOWN.NS', message: 'Quote provider returned HTTP 503.' }] })
      expect(state.resolveSymbol).toHaveBeenCalledExactlyOnceWith('UNKNOWN.NS')
    } finally { vi.useRealTimers() }
  })

  it('rejects delayed BSE-only quote requests before calling any provider', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const handler = createQuoteHandler({ fetcher, now: () => NOW })
    const response = await handler(new Request('http://localhost/api/quotes?symbols=500325.BO'))
    expect(response.status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
    expect(state.resolveSymbol).not.toHaveBeenCalled()
    expect(await response.json()).toEqual({ error: 'Delayed BSE quotes are disabled. Use a verified NSE pricing mapping.' })
  })

  it('rejects malformed symbols before making an upstream request', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const handler = createQuoteHandler({ fetcher, now: () => NOW })

    const response = await handler(
      new Request('http://localhost/api/quotes?symbols=https%3A%2F%2Fexample.com'),
    )

    expect(response.status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
    await expect(response.json()).resolves.toEqual({
      error: 'Symbols must use a supported market symbol format.',
    })
  })

  it('rejects portfolios larger than the endpoint limit', async () => {
    const symbols = Array.from({ length: 26 }, (_, index) => `S${index}.NS`).join(',')
    const handler = createQuoteHandler({ fetcher: vi.fn<typeof fetch>(), now: () => NOW })

    const response = await handler(
      new Request(`http://localhost/api/quotes?symbols=${symbols}`),
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Request at most 25 symbols.',
    })
  })
})

describe('Yahoo snapshot timing', () => {
  const headers = (cacheControl: string | null, age: string | null) => new Headers({ ...(cacheControl ? { 'cache-control': cacheControl } : {}), ...(age ? { age } : {}) })

  it('derives when the shared snapshot can next change from its lifetime and age', () => {
    expect(yahooSnapshotExpiry(headers('public, max-age=300, stale-while-revalidate=120', '118'), 1_000)).toBe(1_000 + 182_000)
    expect(yahooSnapshotExpiry(headers('public, max-age=300', null), 1_000)).toBe(301_000)
  })

  it('gives no time for expired, unbounded or missing lifetimes', () => {
    expect(yahooSnapshotExpiry(headers('public, max-age=300', '305'), 1_000)).toBeNull()
    expect(yahooSnapshotExpiry(headers('public, max-age=86400', '0'), 1_000)).toBeNull()
    expect(yahooSnapshotExpiry(headers('no-store', null), 1_000)).toBeNull()
    expect(yahooSnapshotExpiry(headers(null, '10'), 1_000)).toBeNull()
  })

  const at = Date.parse('2026-11-19T05:00:00Z')
  const known = (listed: string[], status = 404) => vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input))
    if (!url.pathname.includes('/finance/spark')) return new Response('SYMBOL,SERIES,DATE1,PREV_CLOSE,CLOSE_PRICE\nNSEONLY,EQ,18-Nov-2026,100,101\n')
    const found = url.searchParams.get('symbols')!.split(',').filter((symbol) => listed.includes(symbol))
    if (!found.length) return new Response('{}', { status })
    return new Response(yahooBatchResponse(found, at / 1000 - 60).body, { headers: { 'cache-control': 'public, max-age=300', age: '100' } })
  })
  const ask = async (fetcher: typeof fetch, symbols: string) => {
    const response = await createQuoteHandler({ fetcher, now: () => at })(new Request(`http://localhost/api/quotes?symbols=${symbols}`))
    return { status: response.status, body: await response.json() }
  }

  it('passes the expiry to the app even when a symbol is missing', async () => {
    const { body: complete } = await ask(known(['RELIANCE.NS']), 'RELIANCE.NS')
    expect(complete.nextUpdateAt).toBe(new Date(at + 200_000).toISOString())
    const { body: partial } = await ask(known(['RELIANCE.NS']), 'RELIANCE.NS,TCS.NS')
    expect(partial.errors).toHaveLength(1)
    expect(partial.nextUpdateAt).toBe(complete.nextUpdateAt)
  })

  it('asks again after five minutes for symbols Yahoo does not list, priced elsewhere or not', async () => {
    const recheck = new Date(at + 300_000).toISOString()
    const unknown = await ask(known([]), 'NOSUCH.NS')
    expect(unknown).toMatchObject({ status: 502, body: { quotes: [], nextUpdateAt: recheck } })
    const nseClose = await ask(known([]), 'NSEONLY.NS')
    expect(nseClose).toMatchObject({ status: 200, body: { quotes: [{ source: 'nse-close', price: 101 }], nextUpdateAt: recheck } })
    state.resolveSymbol.mockResolvedValue('NEWNAME.NS')
    const renamed = await ask(known(['NEWNAME.NS']), 'OLDNAME.NS')
    expect(renamed).toMatchObject({ status: 200, body: { quotes: [{ symbol: 'OLDNAME.NS', resolvedSymbol: 'NEWNAME.NS' }], nextUpdateAt: recheck } })
  })

  it.each([429, 500])('gives no time to wait for when Yahoo fails with HTTP %i', async (status) => {
    const { body } = await ask(known([], status), 'RELIANCE.NS')
    expect(body.nextUpdateAt).toBeUndefined()
  })
})
