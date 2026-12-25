import { fundPlan } from './fundSchemes'
import type { HealthReference } from './healthReferenceProtocol'
import { instrumentLabel, pricingProviderSymbol, shortHoldingName } from './instruments'
import type { InvestmentSnapshot } from './investmentWorkspace'
import type { HistoryPoint } from './live'
import type { HoldingSpan } from './portfolioBackcast'
import type { Position } from './types'

/** A holding at least one check points at, with the figures the checks read. */
export interface HealthRow {
  id: string
  name: string
  /** Share of the portfolio, percent. */
  weight: number
  /** Percentage points ahead of NIFTY 50 over the past year; null when not compared. */
  gap: number | null
  earnings: number | null
  /** A problem that has no figure. */
  marker: 'On NSE’s watch list' | 'Regular plan' | null
  over: { weight: boolean; gap: boolean; earnings: boolean }
  /** What each problem means, one per problem, without repeating the figures. */
  reasons: string[]
}

export interface PortfolioHealth {
  /** Whether any check applies to these holdings. */
  applies: boolean
  loading: boolean
  /** Share of the portfolio any check points at; null while loading, or when nothing was found but a check has no answer. */
  share: number | null
  /** Stocks on NSE's lists first, then the most problems, then the largest. */
  rows: HealthRow[]
  /** What the checks that found nothing mean. */
  clear: string[]
  /** What could not be checked. */
  missing: string[]
}

type HealthSnapshot = Pick<InvestmentSnapshot, 'positions' | 'contributions'>
interface Item { id: string; name: string; weight: number; type: Position['type']; position: Position }

const DAY_MS = 86_400_000
/** An Indian equity fund may hold at most 10% in one company. */
const ONE_STOCK_LIMIT = 10
const TRAILING_POINTS = 10
const EARNINGS_MULTIPLE = 2
const YEAR_DAYS = 300
/** Funds that do not aim to follow Indian shares, and payout plans whose NAV falls with every payout. */
const OTHER_MARKETS = /\b(gold|silver|debt|liquid|gilt|bonds?|overnight|money market|duration|arbitrage|hybrid|balanced|credit|floater|banking (?:and|&) psu|g-?sec|sdl|global|international|overseas|us|nasdaq|s&p|nyse|china|hang seng|idcw|dividend(?! yield))\b/i

const symbolOf = (position: Position) => pricingProviderSymbol(position)?.replace(/\.NS$/i, '').toUpperCase()
const holdings = (count: number) => `${count} ${count === 1 ? 'holding' : 'holdings'}`

/** The last close on or before a date, no more than a week older. */
function closeOn(points: readonly HistoryPoint[], date: string): number | null {
  let found: HistoryPoint | undefined
  for (const point of points) if (point.date <= date && (!found || point.date > found.date)) found = point
  return found && Date.parse(date) - Date.parse(found.date) <= 7 * DAY_MS ? found.close : null
}

/** Reads every holding against five limits. Checks that do not apply to these holdings are left out. */
export function buildPortfolioHealth({ snapshot, positions: corrected = snapshot.positions, reference, referenceLoading, spans, nifty, historyLoading }: {
  snapshot: HealthSnapshot
  /** Holdings with their type corrected, such as an ETF a statement lists among stocks. */
  positions?: Position[]
  reference: HealthReference | null
  referenceLoading: boolean
  spans: readonly HoldingSpan[]
  nifty: readonly HistoryPoint[]
  historyLoading: boolean
}): PortfolioHealth {
  const positions = new Map(corrected.map((position) => [position.id, position]))
  const items = snapshot.contributions.flatMap((item): Item[] => {
    const position = positions.get(item.id)
    return position && item.priced && item.value > 0 ? [{ id: item.id, name: shortHoldingName(instrumentLabel(position)), weight: item.weight, type: position.type, position }] : []
  })
  const stocks = items.filter((item) => item.type === 'stock')
  const funds = items.filter((item) => item.type === 'mutual-fund')
  const market = items.filter(({ type, position }) => type !== 'other' && !OTHER_MARKETS.test(`${position.name} ${position.category ?? ''} ${position.subCategory ?? ''}`))
  const spanOf = new Map(spans.map((span) => [span.positionId, span]))
  const marketIds = new Set(market.map((item) => item.id))
  const byIsin = new Map(reference?.flags?.map((flag) => [flag.isin, flag]))
  const bySymbol = new Map(reference?.flags?.map((flag) => [flag.symbol, flag]))
  const ratios = new Map(Object.entries(reference?.earnings?.companies ?? {}))
  const indexRatio = reference?.earnings?.index ?? null

  const gapOf = (item: Item) => {
    const span = marketIds.has(item.id) ? spanOf.get(item.id) : undefined
    if (!span || Date.parse(span.to.date) - Date.parse(span.from.date) < YEAR_DAYS * DAY_MS) return null
    const start = closeOn(nifty, span.from.date), end = closeOn(nifty, span.to.date)
    return start && end ? (span.to.close / span.from.close - end / start) * 100 : null
  }
  const read = items.map((item) => {
    const stock = item.type === 'stock', symbol = symbolOf(item.position) ?? ''
    const gap = gapOf(item)
    const earnings = stock ? ratios.get(symbol) ?? null : null
    const flag = stock ? byIsin.get(item.position.isin?.toUpperCase() ?? '') ?? bySymbol.get(symbol) : undefined
    const plan = item.type === 'mutual-fund' ? fundPlan(item.position.name || item.position.ticker) ?? fundPlan(item.position.mfScheme?.name ?? '') : null
    const over = {
      weight: stock && item.weight > ONE_STOCK_LIMIT,
      gap: gap != null && gap <= -TRAILING_POINTS,
      earnings: earnings != null && indexRatio != null && earnings >= indexRatio * EARNINGS_MULTIPLE,
    }
    const reasons = [
      ...(flag ? [`${flag.label}. NSE may limit trading.`] : []),
      ...(over.weight ? [`A large share for one stock. Funds may hold at most ${ONE_STOCK_LIMIT}% in one company.`] : []),
      ...(over.gap ? ['Well behind NIFTY 50 over the past year.'] : []),
      ...(over.earnings ? [`Expensive for its profit. NIFTY 50’s P/E is ${indexRatio!.toFixed(1)}. Fast growers can deserve more.`] : []),
      ...(plan === 'regular' ? ['Pays a yearly commission; a Direct plan does not. Check tax and exit load before switching.'] : []),
    ]
    return { item, gap, earnings, flag, plan, over, reasons }
  })

  const rows = read.filter(({ reasons }) => reasons.length).sort((a, b) => Number(!!b.flag) - Number(!!a.flag) || b.reasons.length - a.reasons.length || b.item.weight - a.item.weight)
    .map(({ item, gap, earnings, flag, plan, over, reasons }): HealthRow => ({
      id: item.id, name: item.name, weight: item.weight, gap, earnings, over, reasons,
      marker: flag ? 'On NSE’s watch list' : plan === 'regular' ? 'Regular plan' : null,
    }))

  const clear: string[] = [], missing: string[] = []
  /** `unread` of the `total` holdings a check covers had nothing to read. */
  const report = (total: number, unread: number, found: boolean, fine: string, lacking: string, loading: boolean) => {
    if (!total || loading && unread === total) return
    if (unread < total && !found) clear.push(fine)
    if (unread) missing.push(`${lacking} for ${unread === total && total > 1 ? 'any holding' : holdings(unread)}`)
  }
  const count = (test: (entry: typeof read[number]) => boolean) => read.filter(test).length
  const isStock = ({ item }: typeof read[number]) => item.type === 'stock'
  report(stocks.length, 0, read.some(({ over }) => over.weight), `No stock above ${ONE_STOCK_LIMIT}%`, '', false)
  report(market.length, count(({ item, gap }) => marketIds.has(item.id) && gap == null), read.some(({ over }) => over.gap), 'None far behind NIFTY 50', 'No year of prices', historyLoading)
  report(stocks.length, count((entry) => isStock(entry) && entry.earnings == null), read.some(({ over }) => over.earnings), 'No very high P/E', 'No P/E', referenceLoading)
  report(stocks.length, reference?.flags ? stocks.filter(({ position }) => !position.isin && !symbolOf(position)).length : stocks.length, read.some(({ flag }) => flag), 'None on NSE’s watch lists', 'No NSE list check', referenceLoading)
  report(funds.length, count(({ item, plan }) => item.type === 'mutual-fund' && !plan), read.some(({ plan }) => plan === 'regular'), 'No Regular fund plans', 'No plan name', false)

  const loading = market.length > 0 && historyLoading || stocks.length > 0 && referenceLoading
  const share = rows.reduce((total, row) => total + row.weight, 0)
  // A check without a single reading must not pass for a clean one.
  const unanswered = market.length > 0 && read.every(({ gap }) => gap == null)
    || stocks.length > 0 && (!reference?.flags || read.every(({ earnings }) => earnings == null))
    || funds.length > 0 && read.every(({ plan }) => !plan)
  return { applies: market.length + stocks.length + funds.length > 0, loading, share: loading || !share && unanswered ? null : share, rows, clear, missing }
}
