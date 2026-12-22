import type { Position } from './types'
import { delay, fetchText } from './http'
import { holdingIdentity } from './monitor'
import { combinePositions } from './valuation'

export type NewsRegion = 'IN' | 'US' | 'GB'

export interface NewsItem {
  id: string
  title: string
  summary?: string
  source: string
  sourceUrl: string
  publishedAt?: number
  /** Tickers from the user's book this story mentions; empty for market-wide wire stories. */
  matches: string[]
  /** Search includes stories returned by the active query, even when also on the wire. */
  origin: 'wire' | 'search'
}

interface MonitorIssue {
  source: string
  message: string
}

interface NewsFetch {
  items: NewsItem[]
  issues: MonitorIssue[]
}

/**
 * True-external seam. The page only needs normalized news items, never vendor payloads.
 * Wire = Indian market RSS feeds; companyNews = on-demand per-query search.
 */
export interface MarketNewsAdapter {
  fetchWire(options: { signal?: AbortSignal; forceRefresh?: boolean; onPartial?: (feed: NewsFetch) => void }): Promise<NewsFetch>
  fetchCompanyNews(query: string, options: { signal?: AbortSignal; region?: NewsRegion; forceRefresh?: boolean }): Promise<NewsFetch>
}

export interface LoadedMarketFeed extends NewsFetch {
  fetchedAt: number
}

const WIRE_SOURCES = [
  { name: 'Economic Times Markets', url: '/api/news?source=wire-et' },
  { name: 'Google News Markets', url: '/api/news?source=wire-google' },
] as const

export const NEWS_REFRESH_MS = 5 * 60 * 1000
const WIRE_CACHE_MS = NEWS_REFRESH_MS
const WIRE_FAILURE_CACHE_MS = 5 * 60 * 1000
const SEARCH_CACHE_MS = NEWS_REFRESH_MS
const SEARCH_FAILURE_CACHE_MS = 2 * 60 * 1000
const MAX_SEARCH_CACHE_ENTRIES = 64
const NEWS_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000
const RETRY_DELAY_MS = 700

type TextFetcher = (url: string, signal?: AbortSignal) => Promise<string>

interface RawNewsItem {
  title: string
  link: string
  publisher: string
  publishedAt?: number
}

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"', apos: "'", lt: '<', gt: '>', amp: '&', nbsp: ' ',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026',
}

function decodeEntities(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (entity, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity
    const code = decimal ? Number(decimal) : Number.parseInt(hex!, 16)
    if (code === 160) return ' '
    return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity
  })
}

function decodeXml(value: string): string {
  // Publishers often escape headlines twice ("&amp;#8217;"), so a second pass finishes the job.
  return decodeEntities(decodeEntities(value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))).trim()
}

function xmlTag(block: string, tag: string): string | undefined {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))
  return match ? decodeXml(match[1]) : undefined
}

const SOCIAL_PUBLISHERS = /^(?:instagram|facebook|twitter|x|tiktok|youtube|reddit|linkedin|threads|pinterest|quora)\b/i

/** News search appends " - Publisher" to headlines; the publisher is already shown beside the story. */
function withoutPublisherSuffix(title: string, publisher: string): string {
  const suffix = ` - ${publisher}`
  if (title.length <= suffix.length || !title.toLowerCase().endsWith(suffix.toLowerCase())) return title
  return title.slice(0, -suffix.length).trimEnd()
}

/** Tolerant RSS 2.0 reader for publisher feeds and news search results. Social posts are not news. */
export function rssItems(payload: string, fallbackPublisher: string): RawNewsItem[] {
  return [...payload.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap((match) => {
    const block = match[1]
    const title = xmlTag(block, 'title') ?? ''
    const link = (xmlTag(block, 'link') ?? '').trim()
    if (!title || !link || !/^https?:\/\//i.test(link)) return []
    const publisher = xmlTag(block, 'source') ?? xmlTag(block, 'news:source') ?? fallbackPublisher
    if (SOCIAL_PUBLISHERS.test(publisher)) return []
    const dateText = xmlTag(block, 'pubDate')
    const parsedAt = dateText ? Date.parse(dateText) : Number.NaN
    return [{
      title: withoutPublisherSuffix(title, publisher),
      link,
      publisher,
      publishedAt: Number.isFinite(parsedAt) ? parsedAt : undefined,
    }]
  })
}

function toNewsItem(raw: RawNewsItem, idPrefix: string, origin: 'wire' | 'search', cutoff: number): NewsItem | undefined {
  if (raw.publishedAt != null && raw.publishedAt < cutoff) return undefined
  return {
    id: `${idPrefix}:${raw.link}`,
    title: raw.title,
    summary: undefined,
    source: raw.publisher,
    sourceUrl: raw.link,
    publishedAt: raw.publishedAt,
    matches: [],
    origin,
  }
}

// Boilerplate suffixes only. Words like "Industries" stay because they separate
// similarly named groups (Reliance Industries vs Reliance Power).
const NAME_STOPWORDS = /^(LTD|LIMITED|THE|AND|CO|COMPANY|OF|INDIA)$/

/** Meaningful leading words of a company name ("HDFC Bank Ltd" → ["HDFC", "BANK"]). */
export function significantNameWords(name: string): string[] {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !NAME_STOPWORDS.test(word))
    .slice(0, 3)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Which of the user's holdings a headline is about: exact ticker word, collapsed ticker
 * ("HCL Tech" → HCLTECH), or every significant company-name word. */
export function matchedTickers(title: string, holdings: { ticker: string; name: string }[]): string[] {
  return createHoldingMatcher(holdings)(title)
}

/** Finds a ticker written as separate words. Short tickers must end with a word too, so IDEA is not found in "ideas". */
function mentionsCollapsed(titleWords: string[], ticker: string): boolean {
  return titleWords.some((_, start) => {
    let joined = ''
    for (let index = start; index < titleWords.length && joined.length < ticker.length; index += 1) joined += titleWords[index]
    return ticker.length >= 6 ? joined.startsWith(ticker) : joined === ticker
  })
}

// Brokers shorten long names ("TATA CONSULTANCY SERV"), so longer words match from their start; short ones match whole.
function createHoldingMatcher(holdings: { ticker: string; name: string }[]): (title: string) => string[] {
  const matchers = holdings.map((holding) => {
    const ticker = holding.ticker.trim().toUpperCase()
    return {
      ticker: holding.ticker,
      expression: ticker.length >= 2 ? new RegExp(`(^|[^A-Z0-9])${escapeRegExp(ticker)}($|[^A-Z0-9])`) : undefined,
      words: significantNameWords(holding.name),
      collapsedTicker: ticker.replace(/[^A-Z0-9]/g, ''),
    }
  })
  return (title) => {
    const titleUpper = ` ${title.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `
    const titleWords = titleUpper.trim().split(' ')
    const mentionsWord = (word: string) => titleUpper.includes(word.length >= 4 ? ` ${word}` : ` ${word} `)
    return matchers.flatMap(({ ticker, expression, words, collapsedTicker }) => {
      const mentioned = expression?.test(titleUpper) ||
        (collapsedTicker.length >= 4 && mentionsCollapsed(titleWords, collapsedTicker)) ||
        (words.length > 0 && words.every(mentionsWord))
      return mentioned ? [ticker] : []
    })
  }
}

function holdingNewsRegion(position: Position): NewsRegion {
  if (position.exchange === 'NASDAQ' || position.exchange === 'NYSE') return 'US'
  if (position.exchange === 'LSE') return 'GB'
  if (position.exchange === 'NSE' || position.exchange === 'BSE') return 'IN'
  return 'IN'
}

export function eligibleHoldings(positions: Position[]): { identity: string; ticker: string; name: string; region: NewsRegion }[] {
  // Mutual funds have no meaningful news identity in the wire; equities and ETFs do.
  return combinePositions(positions)
    .filter((position) => position.type === 'stock' || position.type === 'etf' ||
      (position.type === 'other' && Boolean(position.providerSymbol)))
    .map((position) => ({ identity: holdingIdentity(position), ticker: position.ticker, name: position.name, region: holdingNewsRegion(position) }))
}

function newsItemKey(item: NewsItem): string {
  return `${item.title.trim().toLowerCase()}:${item.sourceUrl}`
}

export function dedupeItems(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = newsItemKey(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function createMarketNewsAdapter(requestText: TextFetcher = fetchText): MarketNewsAdapter {
  let wireCache: { at: number; ttl: number; result: NewsFetch } | null = null
  const searchCache = new Map<string, { at: number; ttl: number; result: NewsFetch }>()

  const request = async (url: string, signal?: AbortSignal): Promise<string> => {
    try {
      return await requestText(url, signal)
    } catch (error) {
      if (signal?.aborted || (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError'))) throw error
      // The local API caches provider failures for 15s, so a 700ms retry cannot recover a 502.
      if (error instanceof Error && /^HTTP 502\b/.test(error.message)) throw error
      await delay(RETRY_DELAY_MS, signal)
      return requestText(url, signal)
    }
  }

  async function fetchFeed(name: string, url: string, cutoff: number, signal?: AbortSignal): Promise<NewsFetch> {
    const payload = await request(url, signal)
    const items = rssItems(payload, name)
      .map((raw) => toNewsItem(raw, 'wire', 'wire', cutoff))
      .filter((item): item is NewsItem => item != null)
    return { items, issues: [] }
  }

  const fetchWire = async ({ signal, onPartial, forceRefresh }: { signal?: AbortSignal; forceRefresh?: boolean; onPartial?: (feed: NewsFetch) => void } = {}): Promise<NewsFetch> => {
    if (!forceRefresh && wireCache && Date.now() - wireCache.at < wireCache.ttl) return wireCache.result
    const cutoff = Date.now() - NEWS_MAX_AGE_MS
    const received: NewsFetch[] = []
    // Every reachable feed contributes; a partial outage still shows news and names the dead feed.
    const outcomes = await Promise.allSettled(WIRE_SOURCES.map(async (source) => {
      const feed = await fetchFeed(source.name, source.url, cutoff, signal)
      if (!signal?.aborted && feed.items.length > 0) {
        received.push(feed)
        onPartial?.({ items: dedupeItems(received.flatMap((item) => item.items)), issues: [] })
      }
      return feed
    }))
    if (signal?.aborted) throw new DOMException('Wire refresh was cancelled.', 'AbortError')
    const fulfilled = outcomes.filter((outcome): outcome is PromiseFulfilledResult<NewsFetch> => outcome.status === 'fulfilled')
    const issues = fulfilled.length === WIRE_SOURCES.length ? [] : WIRE_SOURCES
      .filter((_, index) => outcomes[index].status === 'rejected')
      .map((source): MonitorIssue => ({ source: source.name, message: 'feed unreachable — showing the other wire sources.' }))
    if (fulfilled.length === 0) {
      const rateLimited = outcomes.some((outcome) => outcome.status === 'rejected' && String(outcome.reason).includes('429'))
      const failure = { items: [], issues: [{ source: 'Market wire', message: rateLimited ? 'News feeds are rate-limiting requests. Retrying in 5 minutes.' : 'Market news is unavailable right now. Retrying in 5 minutes.' }] }
      wireCache = { at: Date.now(), ttl: WIRE_FAILURE_CACHE_MS, result: failure }
      return failure
    }
    const result = { items: dedupeItems(fulfilled.flatMap((outcome) => outcome.value.items)), issues }
    wireCache = { at: Date.now(), ttl: WIRE_CACHE_MS, result }
    return result
  }

  const fetchCompanyNews = async (query: string, { signal, region, forceRefresh }: { signal?: AbortSignal; region?: NewsRegion; forceRefresh?: boolean } = {}): Promise<NewsFetch> => {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) return { items: [], issues: [] }
    const key = `${region ?? 'IN'}:${normalizedQuery}`
    const timestamp = Date.now()
    for (const [storedKey, entry] of searchCache) {
      if (timestamp - entry.at >= entry.ttl) searchCache.delete(storedKey)
    }
    const cached = searchCache.get(key)
    if (cached && !forceRefresh) {
      searchCache.delete(key)
      searchCache.set(key, cached)
      return cached.result
    }
    const cacheResult = (result: NewsFetch, ttl: number) => {
      searchCache.delete(key)
      while (searchCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
        const oldest = searchCache.keys().next().value
        if (oldest === undefined) break
        searchCache.delete(oldest)
      }
      searchCache.set(key, { at: Date.now(), ttl, result })
    }
    const target = `/api/news?source=search&q=${encodeURIComponent(query.trim())}${region ? `&region=${region}` : ''}`
    const cutoff = Date.now() - NEWS_MAX_AGE_MS
    try {
      const payload = await request(target, signal)
      if (signal?.aborted) throw new DOMException('Company search was cancelled.', 'AbortError')
      const result = { items: rssItems(payload, 'News search').map((raw) => toNewsItem(raw, `search:${key}`, 'search', cutoff)).filter((item): item is NewsItem => item != null), issues: [] }
      cacheResult(result, SEARCH_CACHE_MS)
      return result
    } catch (error) {
      if (signal?.aborted) throw error
      const rateLimited = String(error).includes('429')
      const result = { items: [], issues: [{ source: `Search · ${query}`, message: rateLimited ? 'The news search source is rate-limiting requests. Try again shortly.' : 'Company news search failed. Try another query or refresh later.' }] }
      cacheResult(result, SEARCH_FAILURE_CACHE_MS)
      return result
    }
  }

  return { fetchWire, fetchCompanyNews }
}

const marketNewsAdapter = createMarketNewsAdapter()

/** Wire always loads; the optional query layers a company deep-dive on top. Both failures surface as issues. */
export async function loadMarketFeed(
  positions: Position[],
  options: { signal?: AbortSignal; query?: string; region?: NewsRegion; forceRefresh?: boolean; onPartial?: (feed: LoadedMarketFeed) => void } = {},
  adapter: MarketNewsAdapter = marketNewsAdapter,
): Promise<LoadedMarketFeed> {
  const holdings = eligibleHoldings(positions)
  const matchTitle = createHoldingMatcher(holdings)
  const tag = (items: NewsItem[]) => dedupeItems(items).map((item) => ({
    ...item,
    matches: matchTitle(item.title),
  }))
  let wire: NewsFetch = { items: [], issues: [] }
  let search: NewsFetch = { items: [], issues: [] }
  const snapshot = (): LoadedMarketFeed => {
    const searchKeys = new Set(search.items.map(newsItemKey))
    return {
      items: tag([...wire.items, ...search.items]).map((item) => searchKeys.has(newsItemKey(item)) ? { ...item, origin: 'search' } : item),
      issues: [...search.issues, ...wire.issues], fetchedAt: Date.now(),
    }
  }
  const publish = () => { if (!options.signal?.aborted) options.onPartial?.(snapshot()) }
  await Promise.all([
    adapter.fetchWire({
      signal: options.signal,
      forceRefresh: options.forceRefresh,
      onPartial: options.onPartial ? (feed) => { wire = feed; publish() } : undefined,
    }).then((feed) => { wire = feed }),
    options.query?.trim() ? adapter.fetchCompanyNews(options.query, options).then((feed) => { search = feed; publish() }) : Promise.resolve(),
  ])
  return snapshot()
}
