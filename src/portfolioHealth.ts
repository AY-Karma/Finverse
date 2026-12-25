import { fundPlan } from './fundSchemes'
import type { HealthReference } from './healthReferenceProtocol'
import { instrumentLabel, pricingProviderSymbol, shortHoldingName } from './instruments'
import type { InvestmentSnapshot } from './investmentWorkspace'
import type { HistoryPoint } from './live'
import type { HoldingSpan } from './portfolioBackcast'
import type { Position } from './types'

export type HealthCheckId = 'one-stock' | 'trailing' | 'surveillance' | 'earnings' | 'regular-plans'

export interface HealthCheck {
  id: HealthCheckId
  label: string
  /** Share of the whole portfolio this check points at; null while it cannot be read. */
  share: number | null
  /** Why these holdings are flagged, what a clean result means, or why there is no answer. */
  note: string
  flagged: { id: string; name: string; detail: string }[]
}

export interface PortfolioHealth {
  /** Share of the portfolio any check points at; null while loading, or when nothing was found but a check has no answer. */
  share: number | null
  checks: HealthCheck[]
}

type HealthSnapshot = Pick<InvestmentSnapshot, 'positions' | 'contributions'>
interface Item { id: string; name: string; weight: number; type: Position['type']; position: Position }
type Finding = { note: string; unread?: boolean; flagged: { item: Item; detail: string }[] }

const DAY_MS = 86_400_000
/** An Indian equity fund may hold at most 10% in one company. */
const ONE_STOCK_LIMIT = 10
const TRAILING_POINTS = 10
const EARNINGS_MULTIPLE = 2
const YEAR_DAYS = 300
/** Funds that do not aim to follow Indian shares, and payout plans whose NAV falls with every payout. */
const OTHER_MARKETS = /\b(gold|silver|debt|liquid|gilt|bonds?|overnight|money market|duration|arbitrage|hybrid|balanced|credit|floater|banking (?:and|&) psu|g-?sec|sdl|global|international|overseas|us|nasdaq|s&p|nyse|china|hang seng|idcw|dividend(?! yield))\b/i

const symbolOf = (position: Position) => pricingProviderSymbol(position)?.replace(/\.NS$/i, '').toUpperCase()
const leftOut = (count: number, reason: string) => count ? ` ${count} ${reason}.` : ''

/** The last close on or before a date, no more than a week older. */
function closeOn(points: readonly HistoryPoint[], date: string): number | null {
  let found: HistoryPoint | undefined
  for (const point of points) if (point.date <= date && (!found || point.date > found.date)) found = point
  return found && Date.parse(date) - Date.parse(found.date) <= 7 * DAY_MS ? found.close : null
}

function oneStock(stocks: Item[]): Finding {
  const flagged = stocks.filter((item) => item.weight > ONE_STOCK_LIMIT).map((item) => ({ item, detail: `${item.weight.toFixed(1)}%` }))
  return {
    note: flagged.length ? `Stocks above ${ONE_STOCK_LIMIT}% of your portfolio, the most a fund may hold in one company.` : `No stock is above ${ONE_STOCK_LIMIT}% of your portfolio.`,
    flagged,
  }
}

function trailing(items: Item[], spans: readonly HoldingSpan[], nifty: readonly HistoryPoint[], loading: boolean): Finding {
  const byId = new Map(spans.map((span) => [span.positionId, span]))
  const gaps = items.flatMap((item) => {
    const span = byId.get(item.id)
    if (!span || Date.parse(span.to.date) - Date.parse(span.from.date) < YEAR_DAYS * DAY_MS) return []
    const start = closeOn(nifty, span.from.date), end = closeOn(nifty, span.to.date)
    return start && end ? [{ item, gap: (span.to.close / span.from.close - end / start) * 100 }] : []
  })
  if (!gaps.length) return { unread: true, note: loading ? 'Loading a year of prices.' : 'A year of prices is not available yet.', flagged: [] }
  const flagged = gaps.filter(({ gap }) => gap <= -TRAILING_POINTS).sort((a, b) => a.gap - b.gap).map(({ item, gap }) => ({ item, detail: `−${Math.abs(gap).toFixed(0)} pts` }))
  return {
    note: `${flagged.length ? '' : 'Nothing is '}${TRAILING_POINTS} points or more behind NIFTY 50 over the past year.${leftOut(items.length - gaps.length, 'without a year of prices')}`,
    flagged,
  }
}

function surveillance(stocks: Item[], reference: HealthReference | null, loading: boolean): Finding {
  if (!reference?.flags) return { unread: true, note: loading ? 'Checking NSE’s lists.' : 'NSE’s lists could not be read.', flagged: [] }
  const checked = stocks.filter(({ position }) => position.isin || symbolOf(position))
  if (!checked.length) return { unread: true, note: 'These stocks have no NSE identity to check.', flagged: [] }
  const byIsin = new Map(reference.flags.map((flag) => [flag.isin, flag]))
  const bySymbol = new Map(reference.flags.map((flag) => [flag.symbol, flag]))
  const flagged = checked.flatMap((item) => {
    const flag = byIsin.get(item.position.isin?.toUpperCase() ?? '') ?? bySymbol.get(symbolOf(item.position) ?? '')
    return flag ? [{ item, detail: flag.label }] : []
  })
  return {
    note: `${flagged.length ? 'Unusual price moves, weak finances or insolvency. NSE may limit trading in these.' : 'NSE has not flagged your stocks for unusual price moves, weak finances or insolvency.'}${leftOut(stocks.length - checked.length, 'could not be checked')}`,
    flagged,
  }
}

function earnings(stocks: Item[], reference: HealthReference | null, loading: boolean): Finding {
  const source = reference?.earnings
  if (!source) return { unread: true, note: loading ? 'Loading company earnings.' : 'NSE’s earnings figures could not be read.', flagged: [] }
  const ratios = new Map(Object.entries(source.companies))
  const rated = stocks.flatMap((item) => {
    const ratio = ratios.get(symbolOf(item.position) ?? '')
    return ratio ? [{ item, ratio }] : []
  })
  if (!rated.length) return { unread: true, note: 'NSE has no earnings figure for these stocks.', flagged: [] }
  const flagged = rated.filter(({ ratio }) => ratio >= source.index * EARNINGS_MULTIPLE).sort((a, b) => b.ratio - a.ratio).map(({ item, ratio }) => ({ item, detail: `P/E ${ratio.toFixed(1)}` }))
  return {
    note: `${flagged.length ? 'P/E' : 'No P/E is'} at least twice NIFTY 50’s ${source.index.toFixed(1)}.${flagged.length ? ' Fast growers can deserve it.' : ''}${leftOut(stocks.length - rated.length, 'without an earnings figure')}`,
    flagged,
  }
}

function regularPlans(funds: Item[]): Finding {
  const plans = funds.map((item) => ({ item, plan: fundPlan(item.position.name || item.position.ticker) ?? fundPlan(item.position.mfScheme?.name ?? '') }))
  const flagged = plans.filter(({ plan }) => plan === 'regular').map(({ item }) => ({ item, detail: 'Regular' }))
  const unnamed = plans.filter(({ plan }) => !plan).length
  if (!flagged.length && unnamed) return { unread: true, note: 'Your statement does not say which plan these funds are.', flagged }
  if (!flagged.length) return { note: 'All your funds are Direct plans, which pay no commission.', flagged }
  return { note: `Regular plans pay a yearly commission; Direct plans do not. Check tax and exit load before switching.${leftOut(unnamed, 'without a plan name')}`, flagged }
}

/** How much of the portfolio each check points at. Checks that do not apply to these holdings are left out. */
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
  }).sort((a, b) => b.weight - a.weight)
  const stocks = items.filter((item) => item.type === 'stock')
  const funds = items.filter((item) => item.type === 'mutual-fund')
  const market = items.filter(({ type, position }) => type !== 'other' && !OTHER_MARKETS.test(`${position.name} ${position.category ?? ''} ${position.subCategory ?? ''}`))
  const check = (id: HealthCheckId, label: string, applies: Item[], finding: () => Finding): HealthCheck[] => {
    if (!applies.length) return []
    const { note, unread, flagged } = finding()
    return [{ id, label, note, share: unread ? null : flagged.reduce((total, { item }) => total + item.weight, 0), flagged: flagged.map(({ item, detail }) => ({ id: item.id, name: item.name, detail })) }]
  }
  const checks = [
    ...check('trailing', 'Trailing NIFTY 50', market, () => trailing(market, spans, nifty, historyLoading)),
    ...check('one-stock', 'Too much in one stock', stocks, () => oneStock(stocks)),
    ...check('earnings', 'Expensive for its profit', stocks, () => earnings(stocks, reference, referenceLoading)),
    ...check('surveillance', 'On NSE’s watch lists', stocks, () => surveillance(stocks, reference, referenceLoading)),
    ...check('regular-plans', 'Regular fund plans', funds, () => regularPlans(funds)),
  ]
  const found = new Set(checks.flatMap(({ flagged }) => flagged.map(({ id }) => id)))
  const share = items.reduce((total, item) => total + (found.has(item.id) ? item.weight : 0), 0)
  return {
    share: !historyLoading && !(stocks.length && referenceLoading) && checks.length && (share > 0 || checks.every((item) => item.share != null)) ? share : null,
    checks,
  }
}
