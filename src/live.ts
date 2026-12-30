import type { LiveQuote, Position } from './types'
import { quoteKey } from './valuation'
import { createSharedRequest } from './sharedRequest'
import { delay } from './http'
import { dropExpiredPriceHistory, dropOldestPriceHistory } from './priceHistoryCache'
import { getMarketCalendarInfo, isRegularMarketOpen, isSpecialMarketOpen } from './marketCalendar'
import { hasCompatibleFundScheme } from './fundSchemes'
import { checkedThisRound, navCheckDue, recordNavChecks, savedNavCheck, validNavs } from './navChecks'
import { normalizePosition, pricingProviderSymbol } from './instruments'
import {
  MAX_MARKET_SYMBOLS,
  MAX_SCHEME_CODES,
  isMarketSymbol,
  type EquityQuoteSource,
  type HistoryPayload,
  type MarketQuotePayload,
  type QuotesPayload,
} from './marketDataProtocol'

/** Dev/test override: ?live=1 forces the market to be treated as open. */
const FORCE_LIVE =
  import.meta.env.DEV && typeof location !== 'undefined' && /[?&]live=1(\b|&|$)/.test(location.search)

/** True during regular NSE cash-market hours or an announced special session. */
export function isMarketOpen(date: Date = new Date()): boolean {
  return FORCE_LIVE || isRegularMarketOpen(date) || isSpecialMarketOpen(date)
}

/** The IST calendar date (YYYY-MM-DD) for "has this NAV already been fetched today?" checks. */
function istDate(date: Date = new Date()): string {
  return new Date(date.getTime() + (5 * 60 + 30) * 60 * 1000).toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Symbol resolution: imported ticker -> Yahoo symbol
// ---------------------------------------------------------------------------

/**
 * Only a supported, resolved listing reaches the provider. Names and uncertain
 * venue/currency metadata remain on imported prices until reviewed.
 */
export function resolveYahooSymbol(p: Position): string | null {
  if (p.type === 'mutual-fund') return null
  const normalized = normalizePosition(p)
  return normalized.identityIssue ? null : pricingProviderSymbol(normalized) ?? null
}

// ---------------------------------------------------------------------------
// Equity quotes. The same-origin server endpoint batches and validates symbols,
// then normalizes provider timestamps before anything reaches portfolio state.
// ---------------------------------------------------------------------------

interface YahooResult {
  price: number
  change: number | null
  pct: number | null
  at: number
  fetchedAt: number
  source: EquityQuoteSource
  /** Earliest time the provider can have a newer price for this symbol's request; null when unknown. */
  nextUpdateAt: number | null
}

function quoteFromPayload(payload: MarketQuotePayload, fetchedAt: number, nextUpdateAt: number | null): YahooResult | null {
  const at = Date.parse(payload.marketTime)
  if (
    !Number.isFinite(payload.price) ||
    payload.price <= 0 ||
    !Number.isFinite(at) ||
    (payload.source !== 'yahoo' && payload.source !== 'nse-close')
  ) return null
  return {
    price: payload.price,
    change: payload.change,
    pct: payload.changePct,
    at,
    fetchedAt,
    source: payload.source,
    nextUpdateAt,
  }
}

interface QuoteBatch {
  quotes: Map<string, YahooResult>
  /** Set even when no price came back, as long as the provider answered. */
  nextUpdateAt: number | null
}

const sharedQuoteBatch = createSharedRequest<QuoteBatch>()
const QUOTE_REQUEST_CONCURRENCY = 4

async function fetchQuoteBatch(batch: string[], signal: AbortSignal): Promise<QuoteBatch> {
  const quotes = new Map<string, YahooResult>()
  let nextUpdateAt: number | null = null
  const params = new URLSearchParams({ symbols: batch.join(',') })
  try {
    const response = await fetch(`/api/quotes?${params}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })
    // A 502 for symbols the provider does not know still says when to ask again.
    if (!response.ok && response.status !== 502) return { quotes, nextUpdateAt }
    const payload = (await response.json()) as QuotesPayload
    const fetchedAt = Date.parse(payload.fetchedAt)
    if (!Number.isFinite(fetchedAt)) return { quotes, nextUpdateAt }
    const hinted = Date.parse(payload.nextUpdateAt ?? '')
    nextUpdateAt = Number.isFinite(hinted) && hinted > fetchedAt ? hinted : null
    for (const item of payload.quotes ?? []) {
      const quote = quoteFromPayload(item, fetchedAt, nextUpdateAt)
      if (quote && batch.includes(item.symbol)) quotes.set(item.symbol, quote)
    }
  } catch {
    signal.throwIfAborted()
  }
  return { quotes, nextUpdateAt }
}

/** Symbols requested within this window share one set of batches; 0 sends each request on its own. */
export const quoteCoalescing = { windowMs: 25 }
let coalescing: { symbols: Set<string>; batches: Promise<string[][]> } | null = null

/**
 * Holdings and the index ticker poll on the same beat, so their symbols go out together: one call where there were two.
 * Each caller still receives only the symbols it asked for.
 */
function batchesOf(symbols: string[]): string[][] {
  const all = [...symbols].sort()
  return Array.from({ length: Math.ceil(all.length / MAX_MARKET_SYMBOLS) }, (_, index) => all.slice(index * MAX_MARKET_SYMBOLS, (index + 1) * MAX_MARKET_SYMBOLS))
}

function sharedBatches(symbols: string[]): Promise<string[][]> {
  if (quoteCoalescing.windowMs <= 0) return Promise.resolve(batchesOf(symbols))
  if (!coalescing) {
    const group: { symbols: Set<string>; batches: Promise<string[][]> } = { symbols: new Set(), batches: Promise.resolve([]) }
    group.batches = new Promise((resolve) => setTimeout(() => {
      if (coalescing === group) coalescing = null
      resolve(batchesOf([...group.symbols]))
    }, quoteCoalescing.windowMs))
    coalescing = group
  }
  for (const symbol of symbols) coalescing.symbols.add(symbol)
  return coalescing.batches
}

export async function fetchYahooPrices(symbols: string[], signal?: AbortSignal): Promise<Map<string, YahooResult>> {
  return (await fetchTimedPrices(symbols, signal)).quotes
}

/** Prices plus when each requested symbol is worth asking about again, priced or not; null after a failed request. */
async function fetchTimedPrices(symbols: string[], signal?: AbortSignal, onBatch?: (quotes: Map<string, YahooResult>) => void): Promise<{ quotes: Map<string, YahooResult>; nextUpdateAt: Map<string, number | null> }> {
  const unique = [...new Set(symbols.map((symbol) => symbol.toUpperCase()).filter(isMarketSymbol))].sort()
  const wanted = new Set(unique)
  const quotes = new Map<string, YahooResult>()
  const nextUpdateAt = new Map<string, number | null>()
  const missing = new Set<string>()
  if (!unique.length) return { quotes, nextUpdateAt }
  const batches = (await sharedBatches(unique)).filter((batch) => batch.some((symbol) => wanted.has(symbol)))
  signal?.throwIfAborted()
  let next = 0
  const worker = async () => {
    while (next < batches.length) {
      signal?.throwIfAborted()
      const batch = batches[next++]
      const { quotes: results, nextUpdateAt: batchNextAt } = await sharedQuoteBatch(batch.join(','), (requestSignal) => fetchQuoteBatch(batch, requestSignal), signal)
      for (const symbol of batch) if (wanted.has(symbol)) nextUpdateAt.set(symbol, batchNextAt)
      const own = new Map([...results].filter(([symbol]) => wanted.has(symbol)))
      for (const [symbol, quote] of own) quotes.set(symbol, quote)
      if (own.size) onBatch?.(own)
      if (results.size) for (const symbol of batch) if (wanted.has(symbol) && symbol.endsWith('.NS') && !results.has(symbol)) missing.add(symbol)
    }
  }
  await Promise.all(Array.from({ length: Math.min(QUOTE_REQUEST_CONCURRENCY, batches.length) }, worker))
  // Healthy batches reach callers before single-symbol requests enable server recovery.
  const recovery = [...missing]
  let nextRecovery = 0
  const recover = async () => {
    while (nextRecovery < recovery.length) {
      signal?.throwIfAborted()
      const symbol = recovery[nextRecovery++]
      // The healthy batch already set this symbol's next check, so a failed recovery cannot speed up the other holdings.
      const { quotes: results } = await sharedQuoteBatch(symbol, (requestSignal) => fetchQuoteBatch([symbol], requestSignal), signal)
      for (const [key, quote] of results) quotes.set(key, quote)
      if (results.size) onBatch?.(results)
    }
  }
  await Promise.all(Array.from({ length: Math.min(QUOTE_REQUEST_CONCURRENCY, recovery.length) }, recover))
  return { quotes, nextUpdateAt }
}

// ---------------------------------------------------------------------------
// Mutual-fund NAV, published once daily: AMFI first, then mfapi.in, whose copy can run days behind
// ---------------------------------------------------------------------------

function navDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const parts = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value)
  if (!parts) return null
  const date = `${parts[3]}-${parts[2]}-${parts[1]}`
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null
}

// Covers the longest Indian market closures while avoiding a scheme's full NAV history.
const LATEST_NAV_WINDOW_DAYS = 14
const NAV_REQUEST_CONCURRENCY = 2
const NAV_REQUEST_GAP_MS = 750
/** Lets holdings and watched funds that ask together share one request. */
const NAV_BATCH_MS = 50

const navLookups = new Map<number, Promise<void>>()
const sharedSchemeNavs = createSharedRequest<HistoryPoint[] | null>()
let nextNavBatch: { codes: number[]; done: Promise<void> } | null = null

/** A fund's latest published NAV. Only asks the providers when a newer one could be out; otherwise answers from the saved check. */
export async function fetchNavByCode(code: number, signal?: AbortSignal): Promise<LiveQuote | null> {
  if (navCheckDue(code)) await untilAborted(navLookups.get(code) ?? queueNavLookup(code), signal)
  const check = savedNavCheck(code)
  return check ? navQuote(check.points, check.fetchedAt) : null
}

function queueNavLookup(code: number): Promise<void> {
  if (!nextNavBatch) {
    const codes: number[] = []
    const done = delay(NAV_BATCH_MS).then(() => { nextNavBatch = null; return lookUpNavs(codes) })
      .finally(() => { for (const item of codes) navLookups.delete(item) })
    nextNavBatch = { codes, done }
  }
  nextNavBatch.codes.push(code)
  navLookups.set(code, nextNavBatch.done)
  return nextNavBatch.done
}

/** AMFI answers for every fund at once; MFAPI is asked once for each fund AMFI left out. */
async function lookUpNavs(codes: number[]): Promise<void> {
  const askedAt = Date.now()
  const answers = await fetchAmfiLatest(codes)
  const missing = codes.filter((code) => !answers.has(code))
  let next = 0
  const worker = async () => {
    for (let first = true; next < missing.length; first = false) {
      const code = missing[next++]
      if (!first) await delay(NAV_REQUEST_GAP_MS)
      answers.set(code, await fetchMfapiLatest(code))
    }
  }
  await Promise.all(Array.from({ length: Math.min(NAV_REQUEST_CONCURRENCY, missing.length) }, () => worker()))
  recordNavChecks(codes.map((code) => [code, answers.get(code) ?? null]), askedAt)
}

function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** The last two NAVs from AMFI, in one request per hundred funds. Schemes it does not list are left out. */
async function fetchAmfiLatest(codes: number[]): Promise<Map<number, HistoryPoint[] | null>> {
  const answers = new Map<number, HistoryPoint[] | null>()
  const sorted = [...codes].sort((a, b) => a - b)
  for (let index = 0; index < sorted.length; index += MAX_SCHEME_CODES) {
    const batch = sorted.slice(index, index + MAX_SCHEME_CODES)
    try {
      const response = await fetch(`/api/schemeNavs?codes=${batch.join(',')}`, { signal: AbortSignal.timeout(12000) })
      if (!response.ok) continue
      const { navs } = (await response.json()) as { navs?: Record<string, unknown> }
      for (const code of batch) {
        const points = validNavs(navs?.[code])
        if (points.length) answers.set(code, points)
      }
    } catch { /* MFAPI covers these funds. */ }
  }
  return answers
}

/** The newest NAV as a quote, with its move from the one published before it. */
function navQuote(history: HistoryPoint[], fetchedAt = Date.now()): LiveQuote | null {
  const latest = history.at(-1)
  if (!latest) return null
  const previous = history.at(-2)
  const change = previous ? latest.close - previous.close : undefined
  const changePct = previous && change != null ? change / previous.close * 100 : undefined
  return {
    price: latest.close,
    at: Date.parse(`${latest.date}T00:00:00+05:30`),
    fetchedAt,
    source: 'nav',
    ...(change != null ? { change } : {}),
    ...(changePct != null && Number.isFinite(changePct) ? { changePct } : {}),
  }
}

async function fetchMfapiLatest(code: number): Promise<HistoryPoint[] | null> {
  const today = istDate()
  const history = await fetchNavHistoryUncached(code, adjacentDay(today, -LATEST_NAV_WINDOW_DAYS), today, AbortSignal.timeout(12000))
  if (history?.length) return history.slice(-2)
  try {
    const response = await fetch(`https://api.mfapi.in/mf/${code}/latest`, { signal: AbortSignal.timeout(10000) })
    if (!response.ok) return null
    const data = (await response.json()) as { data?: { date?: string; nav?: string }[] }
    const latest = navPoints(data.data).slice(-1)
    return latest.length ? latest : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Refresh all holdings, retaining previous quotes on failure.
// Fund NAVs are reused until a newer one could be out.
// ---------------------------------------------------------------------------

export interface LiveQuotesResult {
  quotes: Record<string, LiveQuote>
  updated: number
  failed: number
  skipped: number
  /** Earliest time any refreshed stock can have a newer provider price; absent when unknown or no stocks were refreshed. */
  nextUpdateAt?: number
}

export function quoteRefreshIssueText(result: LiveQuotesResult | null): string | null {
  if (!result || result.failed === 0) return null
  if (result.updated > 0) {
    return `${result.failed} quote${result.failed === 1 ? '' : 's'} retained from previous or imported values.`
  }
  return 'Latest quotes could not be reached. Showing previous or imported prices.'
}

// A one-off catch-up on returning to an old offhours tab, never a polling timer.
export const CLOSED_QUOTE_RECHECK_MS = 24 * 60 * 60_000

function retainNewerQuote(existing: LiveQuote | undefined, incoming: { at: number }, now: number): boolean {
  return Boolean(existing && Number.isFinite(existing.price) && existing.price > 0
    && Number.isFinite(existing.at) && existing.at > incoming.at && existing.at <= now + 300_000)
}

export async function fetchLiveQuotes(
  positions: Position[],
  prev: Record<string, LiveQuote>,
  signal?: AbortSignal,
  onProgress?: (result: LiveQuotesResult) => void,
): Promise<LiveQuotesResult> {
  const activeKeys = new Set(positions.filter((position) => position.type === 'mutual-fund'
    ? hasCompatibleFundScheme(position) : Boolean(resolveYahooSymbol(position))).map(quoteKey))
  const quotes: Record<string, LiveQuote> = Object.fromEntries(Object.entries(prev).filter(([key]) => activeKeys.has(key)))
  const now = new Date()

  // combinePositions normally makes this unique already, but keeping the
  // network module defensive avoids duplicate provider calls for raw callers.
  const unique = Array.from(new Map(positions.map((p) => [quoteKey(p), p])).values())
  type Outcome = { key: string; quote?: LiveQuote; status: 'updated' | 'failed' | 'skipped' }
  const outcomes: Outcome[] = []

  const equities = unique.flatMap((position) => {
    const symbol = position.type === 'mutual-fund' ? null : resolveYahooSymbol(position)
    return symbol ? [{ position, symbol }] : []
  })
  let equityNextUpdateAt: number | undefined
  const refreshEquities = async () => {
    const { quotes: equityQuotes, nextUpdateAt } = await fetchTimedPrices(equities.map(({ symbol }) => symbol), signal, (batch) => {
      if (!onProgress) return
      const delivered: Record<string, LiveQuote> = {}
      for (const { position, symbol } of equities) {
        const quote = batch.get(symbol)
        const key = quoteKey(position)
        if (!quote || retainNewerQuote(quotes[key], quote, now.getTime())) continue
        delivered[key] = { price: quote.price, at: quote.at, fetchedAt: quote.fetchedAt,
          source: quote.source, change: quote.change, changePct: quote.pct }
      }
      if (Object.keys(delivered).length) onProgress({ quotes: delivered, updated: Object.keys(delivered).length, failed: 0, skipped: 0 })
    })
    for (const { position, symbol } of equities) {
      const key = quoteKey(position)
      const quote = equityQuotes.get(symbol)
      outcomes.push(quote
        ? {
            key,
            quote: {
              price: quote.price,
              at: quote.at,
              fetchedAt: quote.fetchedAt,
              source: quote.source,
              change: quote.change,
              changePct: quote.pct,
            },
            status: 'updated',
          }
        : { key, status: 'failed' })
    }
    const hints = equities.map(({ symbol }) => nextUpdateAt.get(symbol) ?? null)
    if (hints.length && hints.every((hint) => hint !== null)) equityNextUpdateAt = Math.min(...hints as number[])
  }
  for (const position of unique) {
    if (position.type !== 'mutual-fund' && !resolveYahooSymbol(position)) {
      outcomes.push({ key: quoteKey(position), status: 'skipped' })
    }
  }

  const refreshFunds = () => Promise.all(unique.filter((position) => position.type === 'mutual-fund').map(async (position) => {
    const key = quoteKey(position)
    if (!hasCompatibleFundScheme(position)) {
      outcomes.push({ key, status: 'failed' })
      return
    }
    const code = position.mfScheme!.code
    const due = navCheckDue(code)
    const quote = await fetchNavByCode(code, signal)
    const check = savedNavCheck(code)
    if (!quote || check?.fetchedAt !== check?.at) outcomes.push({ key, status: 'failed', ...(quote ? { quote } : {}) })
    else outcomes.push({ key, quote, status: due ? 'updated' : 'skipped' })
  }))
  await Promise.all([refreshEquities(), refreshFunds()])

  for (const outcome of outcomes) {
    if (!outcome.quote) continue
    const existing = quotes[outcome.key]
    if (retainNewerQuote(existing, outcome.quote, now.getTime())) {
      outcome.status = 'failed'
      continue
    }
    quotes[outcome.key] = outcome.quote
  }
  return {
    quotes,
    updated: outcomes.filter((o) => o.status === 'updated').length,
    failed: outcomes.filter((o) => o.status === 'failed').length,
    skipped: outcomes.filter((o) => o.status === 'skipped').length,
    ...(equityNextUpdateAt ? { nextUpdateAt: equityNextUpdateAt } : {}),
  }
}

// ---------------------------------------------------------------------------
// Historical price series (daily) for the price-history chart: equities use
// the constrained same-origin history endpoint, mutual funds use
// mfapi.in's NAV history. Daily data only changes once a day, so each
// symbol+range result is cached for 24h and reused across visits.
// ---------------------------------------------------------------------------

export interface HistoryPoint {
  /** Trading date as YYYY-MM-DD. */
  date: string
  /** Daily close (equity) or NAV (mutual fund). */
  close: number
}

const HISTORY_TTL_MS = 24 * 60 * 60 * 1000
const EMPTY_HISTORY_TTL_MS = 60_000
const sharedHistory = createSharedRequest<{ from: string; to: string; points: HistoryPoint[] }>()

interface HistoryCacheEntry {
  from: string
  to: string
  points: HistoryPoint[]
  at: number
}

const parsedHistory = new Map<string, { raw: string; entry: HistoryCacheEntry }>()
const cleanedHistoryStores = new WeakSet<Storage>()
const emptyHistoryRanges = new WeakMap<Storage, Map<string, { history: HistoryCacheEntry; at: number }>>()

function emptyHistoryRangeCache(): Map<string, { history: HistoryCacheEntry; at: number }> | undefined {
  try {
    let ranges = emptyHistoryRanges.get(localStorage)
    if (!ranges) {
      ranges = new Map()
      emptyHistoryRanges.set(localStorage, ranges)
    }
    return ranges
  } catch { return undefined }
}

function rememberHistory(key: string, raw: string, entry: HistoryCacheEntry): HistoryCacheEntry {
  if (parsedHistory.size >= 128 && !parsedHistory.has(key)) {
    const oldest = parsedHistory.keys().next().value
    if (oldest) parsedHistory.delete(oldest)
  }
  parsedHistory.set(key, { raw, entry })
  return entry
}

function historyCacheKey(symbol: string): string {
  return `finverse:history:v2:${symbol}`
}

function readHistoryCache(key: string): HistoryCacheEntry | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) { parsedHistory.delete(key); return null }
    const cached = parsedHistory.get(key)
    const entry = cached?.raw === raw ? cached.entry : JSON.parse(raw) as HistoryCacheEntry
    if (!Array.isArray(entry?.points) || !entry.from || !entry.to || !Number.isFinite(entry.at) || Date.now() - entry.at > HISTORY_TTL_MS) return null
    return rememberHistory(key, raw, entry)
  } catch {
    return null
  }
}

function writeHistoryCache(key: string, entry: HistoryCacheEntry): void {
  try {
    if (!cleanedHistoryStores.has(localStorage)) {
      for (let index = localStorage.length - 1; index >= 0; index -= 1) {
        const storedKey = localStorage.key(index)
        if (storedKey?.startsWith('finverse:history:') && !storedKey.startsWith('finverse:history:v2:')) localStorage.removeItem(storedKey)
      }
      dropExpiredPriceHistory(HISTORY_TTL_MS)
      cleanedHistoryStores.add(localStorage)
    }
    const raw = JSON.stringify(entry)
    try {
      localStorage.setItem(key, raw)
    } catch (error) {
      if (!dropOldestPriceHistory()) throw error
      localStorage.setItem(key, raw)
    }
    rememberHistory(key, raw, entry)
  } catch {
    /* storage unavailable or full — refetch next time */
  }
}

function adjacentDay(date: string, offset: number): string {
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + offset)
  return day.toISOString().slice(0, 10)
}

function historyInRange(points: HistoryPoint[], from: string, to: string): HistoryPoint[] {
  return points.filter((point) => point.date >= from && point.date <= to).map((point) => ({ ...point }))
}

function fetchCachedHistory(
  symbol: string,
  from: Date,
  to: Date,
  fetchRange: (from: string, to: string, signal: AbortSignal) => Promise<HistoryPoint[] | null>,
  signal?: AbortSignal,
  requireLatestNseClose = false,
): Promise<HistoryPoint[]> {
  signal?.throwIfAborted()
  const fromS = istDate(from)
  const toS = istDate(to)
  const key = historyCacheKey(symbol)
  const cached = readHistoryCache(key)
  const calendar = requireLatestNseClose ? getMarketCalendarInfo(new Date()) : undefined
  const completed = calendar?.available && calendar.lastSessionClose ? istDate(calendar.lastSessionClose) : undefined
  const missingClose = cached && completed && completed >= fromS && completed <= toS && !cached.points.some((point) => point.date === completed) ? completed : undefined
  if (cached && cached.from <= fromS && cached.to >= toS && !missingClose) {
    return Promise.resolve(historyInRange(cached.points, fromS, toS))
  }
  const emptyRanges = cached?.points.some((point) => point.date >= fromS && point.date <= toS)
    ? emptyHistoryRangeCache()
    : undefined

  return sharedHistory(key, async (requestSignal) => {
    const ranges: [string, string][] = cached
      ? [
          ...(fromS < cached.from ? [[fromS, adjacentDay(cached.from, -1)] as [string, string]] : []),
          ...(toS > cached.to ? [[adjacentDay(cached.to, 1), toS] as [string, string]] : []),
        ]
      : [[fromS, toS]]
    if (missingClose && !ranges.some(([start, end]) => start <= missingClose && end >= missingClose)) {
      ranges.push([adjacentDay(missingClose, -1), missingClose])
    }
    let next = cached ?? { from: fromS, to: toS, points: [], at: Date.now() }
    const checkedEmptyRanges: string[] = []
    for (const [rangeFrom, rangeTo] of ranges) {
      const rangeKey = JSON.stringify([key, rangeFrom, rangeTo])
      const empty = emptyRanges?.get(rangeKey)
      if (empty?.history === cached && Date.now() - empty.at < EMPTY_HISTORY_TTL_MS) continue
      emptyRanges?.delete(rangeKey)
      const points = await fetchRange(rangeFrom, rangeTo, requestSignal)
      requestSignal.throwIfAborted()
      if (!points) continue
      if (points.length === 0) {
        checkedEmptyRanges.push(rangeKey)
        continue
      }
      next = {
        from: rangeFrom < next.from ? rangeFrom : next.from,
        to: rangeTo > next.to ? rangeTo : next.to,
        points: [...new Map([...next.points, ...points].map((point) => [point.date, point])).values()]
          .sort((a, b) => a.date.localeCompare(b.date)),
        at: Date.now(),
      }
    }
    if (next.points.length > 0) writeHistoryCache(key, next)
    for (const rangeKey of checkedEmptyRanges) {
      if (!emptyRanges) break
      if (emptyRanges.size >= 128) {
        const oldest = emptyRanges.keys().next().value
        if (oldest) emptyRanges.delete(oldest)
      }
      emptyRanges.set(rangeKey, { history: next, at: Date.now() })
    }
    return { from: fromS, to: toS, points: historyInRange(next.points, fromS, toS) }
  }, signal).then((result) => result.from === fromS && result.to === toS
    ? result.points
    : fetchCachedHistory(symbol, from, to, fetchRange, signal, requireLatestNseClose))
}

/** Daily close series for an equity/ETF market symbol. */
export function fetchHistory(symbol: string, from: Date, to: Date, signal?: AbortSignal, cacheIdentity = symbol): Promise<HistoryPoint[]> {
  return fetchCachedHistory(cacheIdentity, from, to, (rangeFrom, rangeTo, requestSignal) => fetchHistoryUncached(symbol, rangeFrom, rangeTo, requestSignal), signal, symbol.endsWith('.NS'))
}

let activeHistoryRequests = 0
const historyWaiters = new Set<() => void>()

async function withHistorySlot<T>(signal: AbortSignal, load: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  while (activeHistoryRequests >= 7) {
    await new Promise<void>((resolve, reject) => {
      const ready = () => { historyWaiters.delete(ready); signal.removeEventListener('abort', abort); resolve() }
      const abort = () => { historyWaiters.delete(ready); reject(signal.reason) }
      historyWaiters.add(ready)
      signal.addEventListener('abort', abort, { once: true })
    })
    signal.throwIfAborted()
  }
  activeHistoryRequests += 1
  try { return await load() }
  finally {
    activeHistoryRequests -= 1
    historyWaiters.values().next().value?.()
  }
}

async function fetchHistoryUncached(symbol: string, from: string, to: string, signal: AbortSignal): Promise<HistoryPoint[] | null> {
  const params = new URLSearchParams({
    symbol,
    from,
    to,
  })
  try {
    return await withHistorySlot(signal, async () => {
      const res = await fetch(`/api/history?${params}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) })
      if (!res.ok) return null
      const json = (await res.json()) as HistoryPayload
      return (json.points ?? []).filter(
        (point) => /^\d{4}-\d{2}-\d{2}$/.test(point.date) && Number.isFinite(point.close) && point.close > 0,
      )
    })
  } catch {
    return null
  }
}

/** Daily NAV series uses the same saved scheme code as latest NAV. */
export function fetchNavHistory(
  position: Position,
  from: Date,
  to: Date,
  signal?: AbortSignal,
): Promise<HistoryPoint[]> {
  signal?.throwIfAborted()
  if (!hasCompatibleFundScheme(position)) return Promise.resolve([])
  const code = position.mfScheme!.code
  return fetchCachedHistory(`mfapi:${code}`, from, to, (rangeFrom, rangeTo, requestSignal) =>
    fetchNavHistoryUncached(code, rangeFrom, rangeTo, requestSignal), signal)
}

/**
 * Published NAVs for a scheme from an IST date (YYYY-MM-DD), or null when no source is reachable. AMFI publishes them first but
 * answers one week at a time; MFAPI, which can run days behind, covers the whole range when AMFI has nothing. Each lookup runs
 * once per check time, and its answer is reused until the next.
 */
export async function fetchSchemeNavs(code: number, from: string, to: string, signal: AbortSignal = AbortSignal.timeout(24000)): Promise<HistoryPoint[] | null> {
  const key = `${code}:${from}`
  const check = savedNavCheck(key)
  if (check && checkedThisRound(check)) return check.fetchedAt ? check.points : null
  return sharedSchemeNavs(key, async (request) => {
    const askedAt = Date.now()
    const published = await fetchAmfiNavs(code, from, request)
    const navs = published?.length ? published : await fetchNavHistoryUncached(code, from, to, request) ?? published
    if (!request.aborted) recordNavChecks([[key, navs]], askedAt)
    return navs
  }, signal)
}

async function fetchAmfiNavs(code: number, from: string, signal: AbortSignal): Promise<HistoryPoint[] | null> {
  try {
    const response = await fetch(`/api/schemeNavs?code=${code}&from=${from}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) })
    if (!response.ok) return null
    const { points } = (await response.json()) as { points?: unknown }
    return Array.isArray(points) ? validNavs(points) : null
  } catch {
    return null
  }
}

function navPoints(rows: { date?: string; nav?: string }[] = []): HistoryPoint[] {
  const points = new Map<string, HistoryPoint>()
  for (const row of rows) {
    const close = Number(row.nav)
    const date = navDate(row.date)
    if (!date || !Number.isFinite(close) || close <= 0 || points.has(date)) continue
    points.set(date, { date, close })
  }
  return [...points.values()].sort((a, b) => a.date.localeCompare(b.date))
}

async function fetchNavHistoryUncached(code: number, from: string | undefined, to: string | undefined, signal: AbortSignal): Promise<HistoryPoint[] | null> {
  try {
    const res = await fetch(
      `https://api.mfapi.in/mf/${code}${from && to ? `?startDate=${from}&endDate=${to}` : ''}`,
      { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) },
    )
    if (!res.ok) return null
    const data = (await res.json()) as { data?: { date?: string; nav?: string }[] }
    return navPoints(data.data)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Manual refresh cooldown. Persisted so a reload cannot bypass the short gap.
// ---------------------------------------------------------------------------

export const MANUAL_REFRESH_COOLDOWN_MS = 5_000
const MANUAL_KEY = 'finverse:manualRefresh'

interface ManualRefreshResult {
  allowed: boolean
  reason?: 'cooldown'
  retryInMs?: number
}

function loadLastManualRefresh(): number {
  try {
    const raw = localStorage.getItem(MANUAL_KEY)
    if (!raw) return 0
    const saved = JSON.parse(raw) as number | number[]
    if (Number.isFinite(saved)) return Number(saved)
    if (Array.isArray(saved)) {
      const valid = saved.filter((value) => Number.isFinite(value))
      return valid.length ? Math.max(...valid) : 0
    }
    return 0
  } catch {
    return 0
  }
}

export function manualRefreshCheck(now: number = Date.now()): ManualRefreshResult {
  const elapsed = now - loadLastManualRefresh()
  if (elapsed < MANUAL_REFRESH_COOLDOWN_MS) {
    return { allowed: false, reason: 'cooldown', retryInMs: MANUAL_REFRESH_COOLDOWN_MS - elapsed }
  }
  return { allowed: true }
}

export function recordManualRefresh(now: number = Date.now()): void {
  try {
    localStorage.setItem(MANUAL_KEY, JSON.stringify(now))
  } catch {
    /* storage unavailable — allow refreshes */
  }
}
