import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMarketNewsAdapter,
  dedupeItems,
  eligibleHoldings,
  loadMarketFeed,
  NEWS_REFRESH_MS,
  matchedTickers,
  rssItems,
  type MarketNewsAdapter,
  type NewsItem,
} from './marketNews'
import type { Position } from './types'
import { holdingIdentity } from './monitor'

const NOW = Date.parse('2026-08-24T10:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toUTCString()

const ET_FEED = `<rss version="2.0"><channel><title>Economic Times</title>
<item><title>Markets rally as IT stocks surge 3%</title><link>https://economictimes.test/markets-rally</link><pubDate>${hoursAgo(1)}</pubDate></item>
<item><title><![CDATA[Reliance Industries Q1 profit up 12%]]></title><link>https://economictimes.test/ril-q1</link><pubDate>${hoursAgo(2)}</pubDate></item>
</channel></rss>`

const BS_FEED = `<rss version="2.0"><channel><title>Share Market Today</title>
<item><title>Nifty ends flat in volatile trade</title><link>https://bs.test/nifty-flat</link><pubDate>${hoursAgo(3)}</pubDate></item>
</channel></rss>`

const BING_FEED = `<rss version="2.0"><channel><title>Results</title>
<item><title>Kotak turns cautious on Indian IT, downgrades Infosys &amp; TCS</title><link>https://bing.test/kotak-it</link><pubDate>${hoursAgo(5)}</pubDate><source>TechCircle</source></item>
<item><title>Reliance share price: Morgan Stanley reiterates positive view</title><link>https://bing.test/ms-ril</link><pubDate>${hoursAgo(6)}</pubDate><source><![CDATA[Market Desk]]></source></item>
</channel></rss>`

const positions: Position[] = [
  { id: 'ril', ticker: 'RELIANCE', name: 'Reliance Industries', type: 'stock', quantity: 1, buyPrice: 100, lastPrice: 100, invested: 100, exchange: 'NSE' },
  { id: 'tcs', ticker: 'TCS', name: 'Tata Consultancy Services', type: 'stock', quantity: 1, buyPrice: 100, lastPrice: 100, invested: 100, exchange: 'NSE' },
  { id: 'fund', ticker: 'FUND123', name: 'Bluechip Growth Fund', type: 'mutual-fund', quantity: 1, buyPrice: 100, lastPrice: 100, invested: 100 },
]

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('rssItems', () => {
  it('decodes numeric, named and double-escaped entities', () => {
    const [item] = rssItems('<item><title>India&#8217;s &amp;#39;big&amp;#39; week&nbsp;&#x2014; M&amp;M &#0;</title><link>https://example.com/a</link></item>', 'Wire')
    expect(item.title).toBe('India\u2019s \'big\' week \u2014 M&M &#0;')
  })

  it('parses titles, links, dates and falls back to the feed publisher', () => {
    const items = rssItems(ET_FEED, 'Economic Times')

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ title: 'Markets rally as IT stocks surge 3%', link: 'https://economictimes.test/markets-rally', publisher: 'Economic Times' })
    expect(items[0].publishedAt).toBe(Date.parse(hoursAgo(1)))
  })

  it('strips a trailing publisher from headlines only when it matches the source', () => {
    const payload = `<rss><channel>
      <item><title>Nifty ends flat - Mint</title><link>https://a.test/1</link><source>Mint</source></item>
      <item><title>Sensex slips - Mint</title><link>https://a.test/2</link><source>Reuters</source></item>
      <item><title>Banks rally - mint</title><link>https://a.test/3</link><source>Mint</source></item>
    </channel></rss>`

    expect(rssItems(payload, 'Feed').map((item) => item.title)).toEqual(['Nifty ends flat', 'Sensex slips - Mint', 'Banks rally'])
  })

  it('skips entries without an http link or title', () => {
    const payload = `<rss><channel>
      <item><title>No link here</title></item>
      <item><title>Local link</title><link>/relative/path</link></item>
      <item><title>Valid</title><link>https://ok.test/story</link></item>
    </channel></rss>`

    expect(rssItems(payload, 'Feed').map((item) => item.title)).toEqual(['Valid'])
  })
})

describe('matchedTickers', () => {
  const holdings = positions.filter((position) => position.type !== 'mutual-fund').map(({ ticker, name }) => ({ ticker, name }))

  it('matches a standalone ticker word but not a substring of another word', () => {
    expect(matchedTickers('TCS share price rises after results', holdings)).toEqual(['TCS'])
    expect(matchedTickers('ATCS Logistics ships quarterly volumes', holdings)).toEqual([])
  })

  it('requires every significant company-name word when the ticker word alone is ambiguous', () => {
    const steelHoldings = [{ ticker: 'TATASTEEL', name: 'Tata Steel Ltd' }]
    expect(matchedTickers('Tata Steel board approves buyback', steelHoldings)).toEqual(['TATASTEEL'])
    expect(matchedTickers('Tata Motors launches an electric SUV line', steelHoldings)).toEqual([])
    expect(matchedTickers('Reliance Industries announces bonus issue', [{ ticker: 'RELIANCE', name: 'Reliance Industries' }])).toEqual(['RELIANCE'])
  })

})

describe('matchedTickers word boundaries', () => {
  it('does not find short names or tickers inside other words', () => {
    expect(matchedTickers('Modular kitchen makers rally', [{ ticker: 'ITC', name: 'ITC Ltd' }])).toEqual([])
    expect(matchedTickers('Top stock ideas for the week', [{ ticker: 'IDEA', name: 'Vodafone Idea' }])).toEqual([])
    expect(matchedTickers('ITC raises cigarette prices', [{ ticker: 'ITC', name: 'ITC Ltd' }])).toEqual(['ITC'])
  })

  it('still accepts shortened broker names and tickers written as words', () => {
    expect(matchedTickers('Tata Consultancy Services wins a deal', [{ ticker: '532540', name: 'TATA CONSULTANCY SERV LT' }])).toEqual(['532540'])
    expect(matchedTickers('HCL Technologies hires', [{ ticker: 'HCLTECH', name: 'HCL Technologies' }])).toEqual(['HCLTECH'])
  })
})

describe('dedupeItems', () => {
  it('removes repeats by title and url regardless of letter case', () => {
    const base: Omit<NewsItem, 'id'> = { title: 'Same Story', summary: undefined, source: 'Feed', sourceUrl: 'https://x.test/1', publishedAt: NOW, matches: [], origin: 'wire' }
    const items: NewsItem[] = [
      { ...base, id: 'a' },
      { ...base, id: 'b', title: 'same story' },
      { ...base, id: 'c', sourceUrl: 'https://x.test/2' },
    ]

    expect(dedupeItems(items).map((item) => item.id)).toEqual(['a', 'c'])
  })
})

describe('eligibleHoldings', () => {
  it('combines same-instrument lots while preserving equal tickers in different markets', () => {
    const airline: Position = { ...positions[0], id: 'airline', ticker: 'AAL', name: 'American Airlines', exchange: 'NASDAQ' }
    const miner: Position = { ...positions[0], id: 'miner', ticker: 'AAL', name: 'Anglo American plc', exchange: 'LSE' }
    const domestic: Position = { ...positions[0], currency: 'INR' }
    const holdings = eligibleHoldings([domestic, { ...domestic, id: 'second-lot' }, airline, miner])
    expect(holdings).toHaveLength(3)
    expect(holdings.map(({ identity, region }) => [identity, region])).toEqual([
      [holdingIdentity(domestic), 'IN'], [holdingIdentity(airline), 'US'], [holdingIdentity(miner), 'GB'],
    ])
  })
  it('covers equities and ETFs plus legacy rows with provider symbols, never mutual funds', () => {
    const legacyOther: Position = { id: 'krn', ticker: 'KRN', name: 'KRN Heat Exchanger', type: 'other', quantity: 1, buyPrice: 1, lastPrice: 1, invested: 1, exchange: 'NSE', providerSymbol: 'KRN.NS' }
    const bareOther: Position = { id: 'unk', ticker: 'UNK', name: 'Unknown Asset', type: 'other', quantity: 1, buyPrice: 1, lastPrice: 1, invested: 1 }
    const etf: Position = { id: 'nifty', ticker: 'NIFTYBEES', name: 'Nippon India ETF Nifty 50 BeES', type: 'etf', quantity: 1, buyPrice: 1, lastPrice: 1, invested: 1 }

    const tickers = eligibleHoldings([...positions, legacyOther, bareOther, etf]).map((holding) => holding.ticker)

    expect(tickers).toEqual(['RELIANCE', 'TCS', 'KRN', 'NIFTYBEES'])
  })

})

describe('market news adapter · wire', () => {
  it('shows a healthy feed before a second source finishes', async () => {
    let finishSecond!: (feed: string) => void
    const second = new Promise<string>((resolve) => { finishSecond = resolve })
    const adapter = createMarketNewsAdapter((url) =>
      url.includes('wire-et') ? Promise.resolve(ET_FEED) : second,
    )
    const partial: NewsItem[][] = []

    const pending = adapter.fetchWire({ onPartial: (result) => partial.push(result.items) })
    await vi.advanceTimersByTimeAsync(0)

    expect(partial[0]?.map((item) => item.title)).toContain('Markets rally as IT stocks surge 3%')
    finishSecond(BS_FEED)
    expect((await pending).items).toHaveLength(3)
  })

  it('ends stalled requests on timeout even when the view supplies an abort signal', async () => {
    const timeout = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    const fetcher = vi.fn<typeof fetch>((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject((options.signal as AbortSignal).reason), { once: true })
    }))
    vi.stubGlobal('fetch', fetcher)
    const adapter = createMarketNewsAdapter()

    let settled = false
    const pending = adapter.fetchWire({ signal: new AbortController().signal }).then((result) => {
      settled = true
      return result
    })
    timeout.abort(new DOMException('News request timed out.', 'TimeoutError'))
    await vi.advanceTimersByTimeAsync(0)

    expect(settled).toBe(true)
    expect((await pending).issues).toHaveLength(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('merges every reachable feed, dedupes them, and caches the wire between refreshes', async () => {
    let calls = 0
    const adapter = createMarketNewsAdapter(async (url) => {
      calls += 1
      return url.includes('wire-et') ? ET_FEED : BS_FEED
    })

    const first = await adapter.fetchWire({})
    const second = await adapter.fetchWire({})

    expect(calls).toBe(2)
    expect(first.items.map((item) => item.title)).toEqual(['Markets rally as IT stocks surge 3%', 'Reliance Industries Q1 profit up 12%', 'Nifty ends flat in volatile trade'])
    expect(first.issues).toEqual([])
    expect(second.items).toEqual(first.items)
    expect(calls).toBe(2)
  })

  it('rechecks both wire and selected-company caches at the five-minute background deadline', async () => {
    const request = vi.fn(async () => ET_FEED)
    const adapter = createMarketNewsAdapter(request)
    await adapter.fetchWire({})
    await adapter.fetchCompanyNews('TCS', {})
    expect(request).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(NEWS_REFRESH_MS - 1)
    await adapter.fetchWire({})
    await adapter.fetchCompanyNews('TCS', {})
    expect(request).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(1)
    await adapter.fetchWire({})
    await adapter.fetchCompanyNews('TCS', {})
    expect(request).toHaveBeenCalledTimes(6)
  })

  it('surfaces a named issue when one wire feed dies but still shows the other', async () => {
    const adapter = createMarketNewsAdapter(async (url) => {
      if (url.includes('wire-et')) throw new Error('HTTP 403')
      return BS_FEED
    })

    // The adapter retries the failed feed after a 700ms timer; advance past it under fake timers.
    const pending = adapter.fetchWire({})
    await vi.advanceTimersByTimeAsync(1500)
    const result = await pending

    expect(result.items.map((item) => item.sourceUrl)).toEqual(['https://bs.test/nifty-flat'])
    expect(result.issues).toEqual([expect.objectContaining({ source: 'Economic Times Markets', message: expect.stringContaining('unreachable') })])
  })

  it('backs off with a rate-limit notice only when every feed fails', async () => {
    let calls = 0
    const adapter = createMarketNewsAdapter(async () => {
      calls += 1
      throw new Error('HTTP 429')
    })

    const pending = adapter.fetchWire({})
    await vi.advanceTimersByTimeAsync(700)
    const failure = await pending
    vi.advanceTimersByTime(60_000)
    const retried = await adapter.fetchWire({})

    expect(failure.items).toEqual([])
    expect(failure.issues[0].message).toContain('rate-limiting')
    expect(retried).toEqual(failure)
    expect(calls).toBe(4)
  })

})

describe('market news adapter · company search', () => {
  it('does not retry server-cached provider failures after 700ms', async () => {
    const request = vi.fn(async () => { throw new Error('HTTP 502') })
    const adapter = createMarketNewsAdapter(request)
    let settled = false
    const pending = adapter.fetchCompanyNews('TCS', {}).then((result) => { settled = true; return result })

    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(true)
    expect((await pending).issues[0].message).toContain('Company news search failed')
    await vi.advanceTimersByTimeAsync(700)
    expect(request).toHaveBeenCalledTimes(1)
    await adapter.fetchCompanyNews('TCS', {})
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('bounds search entries, keeps recently used queries and expires stale results', async () => {
    const request = vi.fn(async () => BING_FEED)
    const adapter = createMarketNewsAdapter(request)
    for (let index = 0; index < 64; index += 1) await adapter.fetchCompanyNews(`Company ${index}`, {})
    await adapter.fetchCompanyNews('Company 0', {})
    await adapter.fetchCompanyNews('Company 64', {})
    await adapter.fetchCompanyNews('Company 0', {})
    expect(request).toHaveBeenCalledTimes(65)
    await adapter.fetchCompanyNews('Company 1', {})
    expect(request).toHaveBeenCalledTimes(66)

    vi.advanceTimersByTime(15 * 60_000)
    await adapter.fetchCompanyNews('Company 0', {})
    expect(request).toHaveBeenCalledTimes(67)
  })

  it('separates the same query by news region while sharing the default Indian search cache', async () => {
    const request = vi.fn(async (_url: string) => BING_FEED)
    const adapter = createMarketNewsAdapter(request)
    const defaultRegion = await adapter.fetchCompanyNews('Shell', {})
    await adapter.fetchCompanyNews('Shell', { region: 'IN' })
    const us = await adapter.fetchCompanyNews('Shell', { region: 'US' })
    const gb = await adapter.fetchCompanyNews('Shell', { region: 'GB' })
    await adapter.fetchCompanyNews(' shell ', { region: 'US' })
    await adapter.fetchCompanyNews('Shell', { region: 'GB' })

    expect(request.mock.calls.map(([url]) => url)).toEqual([
      '/api/news?source=search&q=Shell',
      '/api/news?source=search&q=Shell&region=US',
      '/api/news?source=search&q=Shell&region=GB',
    ])
    expect(us.items[0].id).not.toBe(defaultRegion.items[0].id)
    expect(gb.items[0].id).not.toBe(us.items[0].id)
  })

})

describe('loadMarketFeed', () => {
  it('keeps a fast search result eligible when the same article arrives later on the wire', async () => {
    let finishWire!: (feed: { items: NewsItem[]; issues: [] }) => void
    let publishWire!: (feed: { items: NewsItem[]; issues: [] }) => void
    const searched: NewsItem = { id: 'searched', title: 'Company results', source: 'Search', sourceUrl: 'https://example.test/results', matches: [], origin: 'search' }
    const wire: NewsItem = { ...searched, id: 'wire', origin: 'wire' }
    const visible: string[][] = []
    const pending = loadMarketFeed([], { query: 'Company', onPartial: (feed) => visible.push(feed.items.filter((item) => item.origin === 'search').map((item) => item.title)) }, {
      fetchWire: (options) => { publishWire = options.onPartial!; return new Promise((resolve) => { finishWire = resolve }) },
      fetchCompanyNews: async () => ({ items: [searched], issues: [] }),
    })
    await Promise.resolve()
    publishWire({ items: [wire], issues: [] })
    finishWire({ items: [wire], issues: [] })
    const result = await pending
    expect(visible).toEqual([['Company results'], ['Company results']])
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ id: 'wire', origin: 'search' })
  })

  it('does not publish late partials after a caller cancels a search', async () => {
    const controller = new AbortController()
    let finishSearch!: (feed: { items: NewsItem[]; issues: [] }) => void
    const onPartial = vi.fn()
    const pending = loadMarketFeed([], { query: 'Company', signal: controller.signal, onPartial }, {
      fetchWire: async () => ({ items: [], issues: [] }),
      fetchCompanyNews: () => new Promise((resolve) => { finishSearch = resolve }),
    })
    await Promise.resolve()
    controller.abort()
    onPartial.mockClear()
    finishSearch({ items: [], issues: [] })
    await pending
    expect(onPartial).not.toHaveBeenCalled()
  })

  const makeStub = () => ({
    fetchWire: vi.fn(async (_options: { signal?: AbortSignal }) => ({
      items: [{ id: 'wire:1', title: 'Reliance Industries Q1 profit up 12%', source: 'Economic Times Markets', sourceUrl: 'https://economictimes.test/ril-q1', publishedAt: NOW, matches: [], origin: 'wire' as const }],
      issues: [],
    })),
    fetchCompanyNews: vi.fn(async () => ({
      items: [
        { id: 'search:1', title: 'Morgan Stanley reiterates positive stance on Reliance Industries', source: 'Market Desk', sourceUrl: 'https://bing.test/ms-ril', publishedAt: NOW, matches: [], origin: 'search' as const },
      ],
      issues: [] as never[],
    })),
  })

  it('keeps wire originals while preserving search eligibility for overlapping search results', async () => {
    const adapter = makeStub()
    adapter.fetchCompanyNews.mockResolvedValueOnce({
      items: [
        { id: 'search:1', title: 'Morgan Stanley reiterates positive stance on Reliance Industries', source: 'Market Desk', sourceUrl: 'https://bing.test/ms-ril', publishedAt: NOW, matches: [], origin: 'search' as const },
        { id: 'dup:1', title: 'Reliance Industries Q1 profit up 12%', source: 'Economic Times Markets', sourceUrl: 'https://economictimes.test/ril-q1', publishedAt: NOW, matches: [], origin: 'search' as const },
      ],
      issues: [],
    })
    const feed = await loadMarketFeed(positions, { query: '"Reliance Industries"' }, adapter)

    expect(adapter.fetchCompanyNews).toHaveBeenCalledWith('"Reliance Industries"', expect.objectContaining({ query: '"Reliance Industries"' }))
    expect(feed.items.map((item) => item.id)).toEqual(['wire:1', 'search:1'])
    expect(feed.items.find((item) => item.id === 'wire:1')?.origin).toBe('search')
    expect(feed.items.find((item) => item.id === 'search:1')?.origin).toBe('search')
    expect(feed.items.every((item) => item.matches.includes('RELIANCE'))).toBe(true)
    expect(feed.fetchedAt).toBe(NOW)
  })

  it('never attributes stories to mutual-fund holdings', async () => {
    const fundStory: NewsItem = { id: 'w', title: 'Bluechip Growth Fund beats benchmark', source: 'ET', sourceUrl: 'https://x.test/fund', matches: [], origin: 'wire' }
    const adapter: MarketNewsAdapter = {
      fetchWire: async () => ({ items: [fundStory], issues: [] }),
      fetchCompanyNews: async () => ({ items: [], issues: [] }),
    }

    const feed = await loadMarketFeed(positions, {}, adapter)

    expect(feed.items[0].matches).toEqual([])
  })
})
