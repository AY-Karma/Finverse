import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveQuote, Position } from './types'
import { normalizePosition } from './instruments'
import { quoteKey } from './valuation'
import { marketData } from './marketData'
import { investmentWorkspace } from './investmentWorkspace'
import {
  fetchLiveQuotes,
  fetchHistory,
  fetchNavHistory,
  fetchYahooPrices,
  quoteCoalescing,
  type LiveQuotesResult,
} from './live'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('market data client', () => {
  // These tests are about one caller at a time; the shared-beat coalescing has its own tests below.
  beforeEach(() => { quoteCoalescing.windowMs = 0 })
  afterEach(() => { quoteCoalescing.windowMs = 25 })

  it('retains a newer intraday holding quote when a later refresh falls back to the previous close', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-06T06:00:00Z'))
    const stock = position('TCS')
    const previous = { [quoteKey(stock)]: { price: 3300, at: Date.parse('2026-11-06T05:59:00Z'), fetchedAt: Date.parse('2026-11-06T05:59:10Z'), source: 'yahoo' as const, change: 50, changePct: 1.54 } }
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({
      fetchedAt: '2026-11-06T06:00:00Z', quotes: [{ symbol: 'TCS.NS', price: 3250, marketTime: '2026-11-05T10:00:00Z', source: 'nse-close', change: 10, changePct: 0.31 }],
    })))
    const result = await fetchLiveQuotes([stock], previous)
    expect(result.quotes[quoteKey(stock)]).toEqual(previous[quoteKey(stock)])
    expect(result).toMatchObject({ updated: 0, failed: 1, skipped: 0 })
  })

  it.each(['future prior time'])('accepts a usable quote for %s instead of blocking provider corrections', async (scenario) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-06T06:00:00Z'))
    const stock = position('TCS'), at = Date.now()
    const previous = { [quoteKey(stock)]: { price: scenario === 'invalid prior price' ? -1 : 3300, at: scenario === 'same observation' ? at : at + (scenario === 'invalid prior price' ? 60_000 : 600_000), source: 'yahoo' as const } }
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({
      fetchedAt: new Date().toISOString(), quotes: [{ symbol: 'TCS.NS', price: 3301, marketTime: new Date().toISOString(), source: 'yahoo', change: 51, changePct: 1.57 }],
    })))
    const onProgress = vi.fn()
    const result = await fetchLiveQuotes([stock], previous, undefined, onProgress)
    expect(result.quotes[quoteKey(stock)]).toMatchObject({ price: 3301, at })
    expect(result).toMatchObject({ updated: 1, failed: 0 })
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ quotes: { [quoteKey(stock)]: expect.objectContaining({ price: 3301, at }) }, updated: 1 }))
  })

  it('refreshes only the missing completed NSE close in an otherwise covered cached range', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-07T06:00:00Z'))
    const stored = new Map<string, string>([['finverse:history:v2:CACHECLOSE.NS', JSON.stringify({
      from: '2026-10-01', to: '2026-11-07', at: Date.now(),
      points: [{ date: '2026-10-30', close: 100 }, { date: '2026-11-02', close: 101 }, { date: '2026-11-05', close: 105 }],
    })]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key), key: (index: number) => [...stored.keys()][index] ?? null, get length() { return stored.size } })
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ points: [{ date: '2026-11-05', close: 105 }, { date: '2026-11-06', close: 107 }] }))
    vi.stubGlobal('fetch', fetcher)
    const from = new Date('2026-10-30T00:00:00+05:30')
    const to = new Date('2026-11-06T23:59:59+05:30')
    expect(await fetchHistory('CACHECLOSE.NS', from, to)).toEqual([{ date: '2026-10-30', close: 100 }, { date: '2026-11-02', close: 101 }, { date: '2026-11-05', close: 105 }, { date: '2026-11-06', close: 107 }])
    expect(String(fetcher.mock.calls[0][0])).toContain('from=2026-11-05&to=2026-11-06')
    await fetchHistory('CACHECLOSE.NS', from, to)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('publishes a healthy stock batch before another stock batch and NAV finish', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-09T06:00:00Z'))
    const observedAt = Date.parse('2026-11-09T05:59:58Z')
    const stocks = Array.from({ length: 26 }, (_, index) => normalizePosition({ ...position(`PROGRESS${String(index).padStart(2, '0')}`), exchangeSource: 'explicit', identityVersion: 2 }))
    const fund: Position = { ...position('Progress Fund Direct Growth'), type: 'mutual-fund', mfScheme: { code: 987654, name: 'Progress Fund Direct Growth', source: 'confirmed' } }
    let releaseStock!: () => void
    let releaseFund!: () => void
    const stockGate = new Promise<void>((resolve) => { releaseStock = resolve })
    const fundGate = new Promise<void>((resolve) => { releaseFund = resolve })
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/quotes') {
        const symbols = url.searchParams.get('symbols')!.split(',')
        if (symbols.includes('PROGRESS25.NS')) await stockGate
        return Response.json({ fetchedAt: new Date().toISOString(), quotes: symbols.map((symbol) => ({ symbol, price: 120, change: 20, changePct: 20, marketTime: new Date(observedAt).toISOString(), source: 'yahoo' })) })
      }
      await fundGate
      return Response.json({ data: [{ date: '09-11-2026', nav: '110' }, { date: '06-11-2026', nav: '100' }] })
    })
    vi.stubGlobal('fetch', fetcher)
    const onProgress = vi.fn<(part: LiveQuotesResult) => void>()
    let completed = false
    const pending = fetchLiveQuotes([...stocks, fund], {}, undefined, onProgress).then((result) => { completed = true; return result })
    try {
      await vi.waitFor(() => expect(onProgress).toHaveBeenCalledOnce())
      const first = onProgress.mock.calls[0][0]
      expect(first.updated).toBe(25)
      expect(Object.keys(first.quotes)).toHaveLength(25)
      expect(first.quotes[quoteKey(stocks[0])]).toMatchObject({ price: 120, source: 'yahoo', at: observedAt })
      expect(first.quotes[quoteKey(stocks[25])]).toBeUndefined()
      expect(first.quotes[quoteKey(fund)]).toBeUndefined()
      expect(completed).toBe(false)
      releaseStock()
      await vi.waitFor(() => expect(onProgress).toHaveBeenCalledTimes(2))
      expect(onProgress.mock.calls[1][0].quotes[quoteKey(stocks[25])]).toMatchObject({ price: 120, source: 'yahoo' })
      expect(completed).toBe(false)
    } finally { releaseStock(); releaseFund(); await pending }
    expect(await pending).toMatchObject({ updated: 27, failed: 0, skipped: 0 })
    expect(onProgress).toHaveBeenCalledTimes(2)
  })

  it('does not publish a late stock batch after its caller aborts', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => {
      await gate
      return Response.json({ fetchedAt: new Date().toISOString(), quotes: [{ symbol: 'ABORTPROGRESS.NS', price: 120, change: 20, changePct: 20, marketTime: new Date().toISOString(), source: 'yahoo' }] })
    }))
    const controller = new AbortController()
    const onProgress = vi.fn()
    const pending = fetchLiveQuotes([position('ABORTPROGRESS')], {}, controller.signal, onProgress)
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    controller.abort()
    release()
    await rejected
    expect(onProgress).not.toHaveBeenCalled()
  })

  it('queues excess distinct history requests and removes cancelled waiters before fetching', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const fetcher = vi.fn<typeof fetch>(async () => {
      await gate
      return Response.json({ points: [{ date: '2026-09-22', close: 101 }] })
    })
    vi.stubGlobal('fetch', fetcher)
    const from = new Date('2026-09-01T00:00:00Z')
    const to = new Date('2026-09-23T00:00:00Z')
    const first = Array.from({ length: 7 }, (_, i) => fetchHistory(`QUEUED${i}.NS`, from, to))
    const cancelled = new AbortController()
    const pending = fetchHistory('CANCELLED.NS', from, to, cancelled.signal)
    const failure = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const last = fetchHistory('LAST.NS', from, to)
    await Promise.resolve()
    expect(fetcher).toHaveBeenCalledTimes(7)
    cancelled.abort()
    await failure
    release()
    await Promise.all([...first, last])
    expect(fetcher).toHaveBeenCalledTimes(8)
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('CANCELLED.NS'))).toBe(false)
  })

  it.each([{ nav: '120', fundChange: 10, total: 40 }])('includes a confirmed fund change in a complete same-session portfolio move: $fundChange', async ({ nav, fundChange, total }) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-25T15:00:00Z'))
    const equity = normalizePosition({ ...position('RELIANCE'), exchangeSource: 'explicit', identityVersion: 2 })
    const fund: Position = { ...position('Fund Direct Growth'), type: 'mutual-fund', quantity: 2, mfScheme: { code: 701, name: 'Fund Direct Growth', source: 'confirmed' } }
    vi.stubGlobal('fetch', vi.fn(async (url) => String(url).startsWith('/api/quotes')
      ? Response.json({ fetchedAt: '2026-09-25T10:00:00Z', quotes: [{ symbol: 'RELIANCE.NS', price: 120, change: 20, changePct: 20, marketTime: '2026-09-25T10:00:00Z', source: 'yahoo' }] })
      : Response.json({ data: String(url).endsWith('/latest')
        ? [{ date: '25-09-2026', nav }]
        : [{ date: '25-09-2026', nav }, { date: '24-09-2026', nav: '110' }] })))
    const result = await fetchLiveQuotes([equity, fund], {})
    expect(result.quotes[quoteKey(fund)]).toMatchObject({ price: Number(nav), change: fundChange, source: 'nav' })
    expect(result.quotes[quoteKey(fund)].changePct).toBeCloseTo(fundChange / 110 * 100)
    const snapshot = investmentWorkspace.readSnapshot({ folios: [{ id: 'f', name: 'Reviewed portfolio', importedAt: 1, positions: [equity, fund] }], quotes: result.quotes })
    expect(snapshot).toMatchObject({ dailyChangeDate: '2026-09-25', dailyChangeCount: 2, dailyChange: total })
  })

  it('uses the previous published NAV across weekends and ignores invalid and duplicate-date rows', async () => {
    const fund: Position = { ...position('Fund Direct Growth'), type: 'mutual-fund', mfScheme: { code: 702, name: 'Fund Direct Growth', source: 'confirmed' } }
    vi.stubGlobal('fetch', vi.fn(async (url) => Response.json({ data: String(url).endsWith('/latest')
      ? [{ date: '28-09-2026', nav: '99' }]
      : [{ date: '24-09-2026', nav: '90' }, { date: '28-09-2026', nav: '99' }, { date: '27-09-2026', nav: '0' }, { date: 'invalid', nav: '999' }, { date: '25-09-2026', nav: '100' }, { date: '28-09-2026', nav: '98' }] })))
    const result = await fetchLiveQuotes([fund], {})
    expect(result.quotes[quoteKey(fund)]).toMatchObject({ price: 99, change: -1, changePct: -1, at: Date.parse('2026-09-28T00:00:00+05:30') })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['failed'])('retains the latest NAV without inventing a move when prior history is %s', async (history) => {
    const fund: Position = { ...position('Fund Direct Growth'), type: 'mutual-fund', mfScheme: { code: history === 'missing' ? 703 : 704, name: 'Fund Direct Growth', source: 'confirmed' } }
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).endsWith('/latest')) return Response.json({ data: [{ date: '25-09-2026', nav: '120' }] })
      if (history === 'failed') throw new Error('History unavailable')
      return Response.json({ data: [{ date: '25-09-2026', nav: '120' }] })
    }))
    const result = await fetchLiveQuotes([fund], {})
    expect(result).toMatchObject({ updated: 1, failed: 0 })
    expect(result.quotes[quoteKey(fund)]).toMatchObject({ price: 120, source: 'nav' })
    expect(result.quotes[quoteKey(fund)].change).toBeUndefined()
  })

  it('coalesces overlapping refreshes and bounds parallel symbol batches', async () => {
    let active = 0
    let maximum = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      active += 1
      maximum = Math.max(maximum, active)
      await gate
      active -= 1
      const symbols = new URL(String(url), 'http://localhost').searchParams.get('symbols')!.split(',')
      return Response.json({ fetchedAt: new Date().toISOString(), quotes: symbols.map((symbol) => ({ symbol, price: 120, previousClose: 100, change: 20, changePct: 20, marketTime: new Date().toISOString(), source: 'yahoo' })), errors: [] })
    })
    vi.stubGlobal('fetch', fetcher)
    const positions: Position[] = Array.from({ length: 125 }, (_, i) => ({ id: String(i), ticker: `POOL${i}`, name: '', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: null }))
    const first = fetchLiveQuotes(positions, {})
    const second = fetchLiveQuotes(positions, {})
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4))
    release()
    const results = await Promise.all([first, second])
    expect(results.map((result) => result.updated)).toEqual([125, 125])
    expect(fetcher).toHaveBeenCalledTimes(5)
    expect(maximum).toBe(4)
  })

  it('refetches history after an empty provider response', async () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    })
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ points: [] }))
      .mockResolvedValueOnce(Response.json({ points: [{ date: '2026-09-22', close: 101 }] }))
    vi.stubGlobal('fetch', fetcher)
    const from = new Date('2026-09-01T00:00:00Z')
    const to = new Date('2026-09-23T00:00:00Z')

    await expect(fetchHistory('FMCGIETF.NS', from, to)).resolves.toEqual([])
    await expect(fetchHistory('FMCGIETF.NS', from, to)).resolves.toEqual([{ date: '2026-09-22', close: 101 }])
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('fetches only the missing dates when history expands', async () => {
    const stored = new Map<string, string>([['finverse:history:TCS.NS:2026-09-21:2026-09-22', 'old cache']])
    vi.stubGlobal('localStorage', {
      get length() { return stored.size },
      key: (index: number) => [...stored.keys()][index] ?? null,
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    })
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ points: [{ date: '2026-09-21', close: 100 }, { date: '2026-09-22', close: 101 }] }))
      .mockResolvedValueOnce(Response.json({ points: [{ date: '2026-09-19', close: 98 }] }))
    vi.stubGlobal('fetch', fetcher)
    const date = (day: string) => new Date(`${day}T12:00:00+05:30`)

    await expect(fetchHistory('TCS.NS', date('2026-09-21'), date('2026-09-22'))).resolves.toHaveLength(2)
    await expect(fetchHistory('TCS.NS', date('2026-09-19'), date('2026-09-22'))).resolves.toHaveLength(3)
    await expect(fetchHistory('TCS.NS', date('2026-09-21'), date('2026-09-22'))).resolves.toHaveLength(2)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(String(fetcher.mock.calls[1]?.[0])).toContain('from=2026-09-19&to=2026-09-20')
    expect([...stored.keys()]).toEqual(['finverse:history:v2:TCS.NS'])
  })

  it('batches equity holdings and retains a failed holding without hiding the partial failure', async () => {
    const positions: Position[] = [
      position('RELIANCE'),
      position('TCS'),
    ]
    const previous: Record<string, LiveQuote> = {
      [quoteKey(positions[1])]: { price: 2200, at: 1, source: 'yahoo' },
    }
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        provider: 'yahoo-unofficial',
        fetchedAt: '2026-08-25T06:00:00.000Z',
        quotes: [
          {
            symbol: 'RELIANCE.NS',
            price: 1309.8,
            previousClose: 1316,
            change: -6.2,
            changePct: -0.47,
            marketTime: '2026-08-24T09:45:02.000Z',
            source: 'yahoo',
          },
        ],
        errors: [{ symbol: 'TCS.NS', message: 'No quote returned by the provider.' }],
      }),
    )
    vi.stubGlobal('fetch', fetcher)

    const result = await fetchLiveQuotes(positions, previous)

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('RELIANCE.NS%2CTCS.NS')
    expect(result).toMatchObject({ updated: 1, failed: 1, skipped: 0 })
    expect(result.quotes[quoteKey(positions[1])]).toEqual(previous[quoteKey(positions[1])])
    expect(result.quotes[quoteKey(positions[0])]).toMatchObject({
      price: 1309.8,
      at: Date.parse('2026-08-24T09:45:02.000Z'),
    })
  })

  it('accepts a scheduled newly published NAV and reuses the completed same-day publication', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-25T04:37:00Z'))
    try {
      const fund: Position = { ...position('Fund Direct Growth'), type: 'mutual-fund', mfScheme: { code: 881, name: 'Fund Direct Growth', source: 'confirmed' } }
      const stock = position('INFY')
      let published = false
      const fetcher = vi.fn<typeof fetch>(async (url) => String(url).startsWith('/api/quotes')
        ? Response.json({ fetchedAt: new Date().toISOString(), quotes: [{ symbol: 'INFY.NS', price: 200, change: 2, marketTime: new Date().toISOString(), source: 'yahoo' }] })
        : Response.json({ data: published
          ? [{ date: '25-09-2026', nav: '125' }, { date: '24-09-2026', nav: '120' }]
          : [{ date: '24-09-2026', nav: '120' }, { date: '23-09-2026', nav: '119' }] }))
      vi.stubGlobal('fetch', fetcher)
      const holdings = [stock, fund]
      const folios = [{ id: 'cadence', name: 'Cadence', importedAt: Date.now(), positions: holdings }]
      const initial = await fetchLiveQuotes(holdings, {})
      expect(investmentWorkspace.readSnapshot({ folios, quotes: initial.quotes })).toMatchObject({ dailyChange: 2, dailyChangeCount: 1, sessionHoldingCount: 1 })
      published = true
      vi.setSystemTime(new Date('2026-09-25T08:37:00Z'))
      const updated = await fetchLiveQuotes(holdings, initial.quotes)
      expect(updated).toMatchObject({ updated: 2, failed: 0 })
      expect(updated.quotes[quoteKey(fund)]).toMatchObject({ at: Date.parse('2026-09-25T00:00:00+05:30'), change: 5 })
      expect(investmentWorkspace.readSnapshot({ folios, quotes: updated.quotes })).toMatchObject({ dailyChange: 7, dailyChangeCount: 2, sessionHoldingCount: 2 })
      vi.setSystemTime(new Date('2026-09-25T12:37:00Z'))
      expect(await fetchLiveQuotes(holdings, updated.quotes)).toMatchObject({ updated: 1, skipped: 1 })
      expect(fetcher).toHaveBeenCalledTimes(5)
    } finally { vi.useRealTimers() }
  })

  it('does not use name-based NAVs or request history before a scheme is reviewed', async () => {
    const fund: Position = { ...position('FUND'), type: 'mutual-fund', lastPrice: 120 }
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetcher)
    const result = await fetchLiveQuotes([fund], { 'MF:fund': { price: 999, at: Date.now(), source: 'nav' } })
    expect(result).toEqual({ quotes: {}, updated: 0, failed: 1, skipped: 0 })
    await expect(fetchNavHistory(fund, new Date('2026-09-01T00:00:00Z'), new Date('2026-09-23T00:00:00Z'))).resolves.toEqual([])
    expect(fund.lastPrice).toBe(120)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('does not use a saved scheme whose plan or option contradicts the holding', async () => {
    const fund: Position = { ...position('Example Fund Direct IDCW'), type: 'mutual-fund', mfScheme: { code: 1, name: 'Example Fund Regular Growth', source: 'confirmed' } }
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetcher)
    const result = await fetchLiveQuotes([fund], { 'MF:mfapi:1': { price: 999, at: Date.now(), source: 'nav' } })
    expect(result.quotes).toEqual({})
    await expect(fetchNavHistory(fund, new Date('2026-09-01T00:00:00Z'), new Date('2026-09-23T00:00:00Z'))).resolves.toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('uses the saved code for latest NAV and history, ignoring a name cache and changed imported name', async () => {
    const name = 'Imported fund alias'
    const stored = new Map<string, string>([['finverse:history:v2:mf:importedfundalias', JSON.stringify({ from: '2026-09-01', to: '2026-09-23', points: [{ date: '2026-09-22', close: 999 }], at: Date.now() })]])
    vi.stubGlobal('localStorage', {
      get length() { return stored.size },
      key: (index: number) => [...stored.keys()][index] ?? null,
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    })
    const fund: Position = { ...position(name), type: 'mutual-fund', instrumentKey: 'MF:imported fund alias', mfScheme: { code: 42, name: 'Reviewed Fund Direct IDCW', source: 'confirmed' } }
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [{ date: '22-09-2026', nav: '77.5' }] }))
    vi.stubGlobal('fetch', fetcher)

    const latest = await fetchLiveQuotes([fund], {})
    expect(latest.quotes['MF:mfapi:42']).toMatchObject({ price: 77.5, at: Date.parse('2026-09-22T00:00:00+05:30'), source: 'nav' })
    const range = [new Date('2026-09-01T00:00:00Z'), new Date('2026-09-23T00:00:00Z')] as const
    await expect(fetchNavHistory({ ...fund, name: 'Changed alias' }, ...range)).resolves.toEqual([{ date: '2026-09-22', close: 77.5 }])
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/^https:\/\/api\.mfapi\.in\/mf\/42\?startDate=\d{4}-\d{2}-\d{2}&endDate=\d{4}-\d{2}-\d{2}$/),
      'https://api.mfapi.in/mf/42?startDate=2026-09-01&endDate=2026-09-23',
    ])
    expect(stored.has('finverse:history:v2:mfapi:42')).toBe(true)
    await expect(fetchNavHistory({ ...fund, name: 'Another alias' }, ...range)).resolves.toHaveLength(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await fetchNavHistory({ ...fund, mfScheme: { ...fund.mfScheme!, code: 43 } }, ...range)
    expect(String(fetcher.mock.calls.at(-1)?.[0])).toContain('/mf/43?')
  })

  it('does not fetch or admit a delayed BSE quote beside a same-ticker NSE listing', async () => {
    const holdings = [
      normalizePosition({ ...position('SAME'), id: 'nse', exchange: 'NSE', providerSymbol: 'SAME.NS', identityVersion: 2 }),
      normalizePosition({ ...position('SAME'), id: 'bse', exchange: 'BSE', providerSymbol: 'SAME.BO', identityVersion: 2 }),
    ]
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ fetchedAt: '2026-09-23T06:00:00Z', quotes: [
      { symbol: 'SAME.NS', price: 100, change: 0, changePct: 0, marketTime: '2026-09-23T06:00:00Z', source: 'yahoo' },
      { symbol: 'SAME.BO', price: 200, change: 0, changePct: 0, marketTime: '2026-09-23T06:00:00Z', source: 'yahoo' },
    ] })))
    const result = await fetchLiveQuotes(holdings, {})
    expect(result).toMatchObject({ updated: 1, skipped: 1, failed: 0 })
    expect(result.quotes[quoteKey(holdings[0])].price).toBe(100)
    expect(result.quotes[quoteKey(holdings[1])]).toBeUndefined()
    expect(new URL(String(vi.mocked(fetch).mock.calls[0][0]), 'http://localhost').searchParams.get('symbols')).toBe('SAME.NS')
    expect(holdings[1]).toMatchObject({ exchange: 'BSE', providerSymbol: 'SAME.BO' })
  })

  it.each([
    { ...position('SAME'), exchange: 'OTHER' as const, reportedExchange: 'UNSUPPORTED', lastPrice: 120 },
  ])('keeps unresolved mappings on imported values without requesting guessed symbols: $ticker', async (position) => {
    const holding = normalizePosition(position)
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetcher)
    expect((await fetchLiveQuotes([holding], { [quoteKey(holding)]: { price: 999, at: 1, source: 'yahoo' } })).quotes).toEqual({})
    await expect(marketData.history(holding, new Date('2026-09-01T00:00:00Z'), new Date('2026-09-23T00:00:00Z'))).resolves.toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
    expect(investmentWorkspace.readSnapshot({ folios: [{ id: 'account', name: 'Account', importedAt: 1, positions: [holding] }], quotes: {} })).toMatchObject({ currentValue: 120, quotedCount: 0 })
  })

  it('isolates listing history from legacy symbol caches and conflicting ISIN metadata', async () => {
    const stored = new Map<string, string>([['finverse:history:v2:SAME.NS', JSON.stringify({ from: '2026-09-01', to: '2026-09-23', at: Date.now(), points: [{ date: '2026-09-22', close: 999 }] })]])
    vi.stubGlobal('localStorage', {
      get length() { return stored.size }, key: (index: number) => [...stored.keys()][index] ?? null,
      getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key),
    })
    const first = normalizePosition({ ...position('SAME'), isin: 'INE000000001' })
    const conflicting = normalizePosition({ ...first, id: 'conflict', isin: 'INE000000002' })
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ points: [{ date: '2026-09-22', close: 120 }] }))
    vi.stubGlobal('fetch', fetcher)
    const range = [new Date('2026-09-01T00:00:00Z'), new Date('2026-09-23T00:00:00Z')] as const
    await expect(marketData.history(first, ...range)).resolves.toEqual([{ date: '2026-09-22', close: 120 }])
    await expect(marketData.history(conflicting, ...range)).resolves.toEqual([{ date: '2026-09-22', close: 120 }])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(stored.has(`finverse:history:v2:${quoteKey(first)}`)).toBe(true)
    expect(stored.has(`finverse:history:v2:${quoteKey(conflicting)}`)).toBe(true)
  })
})

function position(ticker: string): Position {
  return {
    id: ticker,
    ticker,
    name: ticker,
    type: 'stock',
    quantity: 1,
    buyPrice: 1,
    lastPrice: 1,
    invested: 1,
    exchange: 'NSE',
  }
}

describe('quote request coalescing and provider timing', () => {
  const payload = (symbols: string[], nextUpdateAt?: string) => Response.json({ provider: 'yahoo-unofficial', fetchedAt: '2026-11-19T05:00:00.000Z',
    quotes: symbols.map((symbol) => ({ symbol, price: 100, previousClose: 99, change: 1, changePct: 1.01, marketTime: '2026-11-19T04:59:00.000Z', source: 'yahoo' })),
    errors: [], ...(nextUpdateAt ? { nextUpdateAt } : {}) })

  it('sends holdings and index symbols asked for on the same beat as one call, each caller getting only its own', async () => {
    const fetcher = vi.fn(async (input: string) => payload(new URL(input, 'http://x').searchParams.get('symbols')!.split(','), '2026-11-19T05:03:00.000Z'))
    vi.stubGlobal('fetch', fetcher)
    const [holdings, indices] = await Promise.all([fetchYahooPrices(['TCS.NS', 'INFY.NS']), fetchYahooPrices(['^NSEI'])])
    expect(fetcher).toHaveBeenCalledOnce()
    expect(new URL(fetcher.mock.calls[0][0], 'http://x').searchParams.get('symbols')).toBe('INFY.NS,TCS.NS,^NSEI')
    expect([...holdings.keys()]).toEqual(['INFY.NS', 'TCS.NS'])
    expect([...indices.keys()]).toEqual(['^NSEI'])
    expect(indices.get('^NSEI')?.nextUpdateAt).toBe(Date.parse('2026-11-19T05:03:00.000Z'))
  })

  it('reports when Yahoo can next change the holdings, and nothing when any batch gives no time', async () => {
    const stock = (ticker: string): Position => ({ id: ticker, ticker, name: ticker, type: 'stock', exchange: 'NSE', exchangeSource: 'explicit', identityVersion: 2,
      currency: 'INR', providerSymbol: `${ticker}.NS`, quantity: 1, buyPrice: 1, invested: 1, lastPrice: 1 })
    quoteCoalescing.windowMs = 0
    try {
      vi.stubGlobal('fetch', vi.fn(async () => payload(['TCS.NS'], '2026-11-19T05:03:00.000Z')))
      expect((await fetchLiveQuotes([stock('TCS')], {})).nextUpdateAt).toBe(Date.parse('2026-11-19T05:03:00.000Z'))
      vi.stubGlobal('fetch', vi.fn(async () => payload(['TCS.NS'])))
      expect((await fetchLiveQuotes([stock('TCS')], {})).nextUpdateAt).toBeUndefined()
      vi.stubGlobal('fetch', vi.fn(async () => payload(['TCS.NS'], '2026-11-19T04:00:00.000Z')))
      expect((await fetchLiveQuotes([stock('TCS')], {})).nextUpdateAt).toBeUndefined()
    } finally { quoteCoalescing.windowMs = 25 }
  })

  it('keeps the wait when one holding has no price, but not when a batch of holdings fails', async () => {
    const stock = (ticker: string): Position => ({ id: ticker, ticker, name: ticker, type: 'stock', exchange: 'NSE', exchangeSource: 'explicit', identityVersion: 2,
      currency: 'INR', providerSymbol: `${ticker}.NS`, quantity: 1, buyPrice: 1, invested: 1, lastPrice: 1 })
    const hint = '2026-11-19T05:03:00.000Z'
    const symbolsOf = (input: string) => new URL(input, 'http://x').searchParams.get('symbols')!.split(',')
    const unlisted = vi.fn(async (input: string) => {
      const found = symbolsOf(input).filter((symbol) => symbol !== 'GONE.NS')
      return found.length ? payload(found, hint) : Response.json({ fetchedAt: '2026-11-19T05:00:00.000Z', quotes: [], errors: [{ symbol: 'GONE.NS', message: '' }], nextUpdateAt: '2026-11-19T05:05:00.000Z' }, { status: 502 })
    })
    vi.stubGlobal('fetch', unlisted)
    expect(await fetchLiveQuotes([stock('TCS'), stock('GONE')], {})).toMatchObject({ updated: 1, failed: 1, nextUpdateAt: Date.parse(hint) })
    expect(unlisted).toHaveBeenCalledTimes(2)
    // The unlisted holding is alone in the second batch of 25.
    const many = Array.from({ length: 25 }, (_, index) => stock(`A${index}`))
    expect(await fetchLiveQuotes([...many, stock('GONE')], {})).toMatchObject({ updated: 25, failed: 1, nextUpdateAt: Date.parse(hint) })
    vi.stubGlobal('fetch', vi.fn(async (input: string) => symbolsOf(input).includes('GONE.NS') ? Response.json({ error: 'Busy' }, { status: 429 }) : payload(symbolsOf(input), hint)))
    expect((await fetchLiveQuotes([...many, stock('GONE')], {})).nextUpdateAt).toBeUndefined()
  })
})
