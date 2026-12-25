import { fundPlan } from './fundSchemes'
import type { HealthReference } from './healthReferenceProtocol'
import { instrumentLabel, pricingProviderSymbol, shortHoldingName } from './instruments'
import type { InvestmentSnapshot } from './investmentWorkspace'
import type { HistoryPoint } from './live'
import type { HoldingSpan } from './portfolioBackcast'
import type { Position } from './types'

export type HealthStatus = 'good' | 'watch' | 'high' | 'unavailable'
export type HealthCheckId = 'biggest-stock' | 'biggest-sector' | 'behind-market' | 'surveillance' | 'earnings' | 'fund-plans'

export interface HealthCheck {
  id: HealthCheckId
  label: string
  status: HealthStatus
  reading: string
  summary: string
  /** What is measured and where the bands sit. */
  about: string
  holdings: { id: string; name: string; detail: string }[]
}

type HealthSnapshot = Pick<InvestmentSnapshot, 'positions' | 'contributions'>
type Item = HealthSnapshot['contributions'][number] & { position: Position; name: string }

const DAY_MS = 86_400_000
const YEAR_DAYS = 300
const LAG_POINTS = 10
/** A single stock may be at most 10% of an Indian equity fund, so that is where watching starts. */
const BANDS = { stock: [10, 20], sector: [25, 40], lag: [25, 50], earnings: [1.25, 1.75] } as const
/** Funds that do not aim to follow Indian shares, and payout plans whose NAV falls with every payout. */
const OTHER_MARKETS = /\b(gold|silver|debt|liquid|gilt|bonds?|overnight|money market|duration|arbitrage|hybrid|balanced|credit|floater|banking (?:and|&) psu|g-?sec|sdl|global|international|overseas|us|nasdaq|s&p|nyse|china|hang seng|idcw|dividend(?! yield))\b/i
const ORDER: Record<HealthStatus, number> = { high: 0, watch: 1, good: 2, unavailable: 3 }

const band = (value: number, [watch, high]: readonly [number, number]): HealthStatus => value >= high ? 'high' : value >= watch ? 'watch' : 'good'
const share = (value: number) => `${value.toFixed(1)}%`
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`
const sum = (items: readonly { value: number }[]) => items.reduce((total, item) => total + item.value, 0)
const symbolOf = (position: Position) => pricingProviderSymbol(position)?.replace(/\.NS$/i, '').toUpperCase()

/** The last close on or before a date, no more than a week older. */
function closeOn(points: readonly HistoryPoint[], date: string): number | null {
  let found: HistoryPoint | undefined
  for (const point of points) if (point.date <= date && (!found || point.date > found.date)) found = point
  return found && Date.parse(date) - Date.parse(found.date) <= 7 * DAY_MS ? found.close : null
}

function biggestStock(stocks: Item[]): HealthCheck {
  const ranked = [...stocks].sort((a, b) => b.value - a.value)
  const top = ranked[0]
  return {
    id: 'biggest-stock', label: 'Biggest stock', status: band(top.weight, BANDS.stock), reading: share(top.weight), summary: `${top.name} is your largest stock.`,
    about: 'Share of your portfolio in one company. To watch from 10%, high from 20%. Funds are left out because each already holds many companies.',
    holdings: ranked.slice(0, 5).map((item) => ({ id: item.id, name: item.name, detail: share(item.weight) })),
  }
}

function biggestSector(stocks: Item[]): HealthCheck {
  const base = { id: 'biggest-sector' as const, label: 'Biggest sector', about: 'Share of your portfolio in stocks from one sector, as named in your statement. To watch from 25%, high from 40%. What your funds hold is not counted.' }
  // Without a sector in the statement a stock is grouped under its asset type.
  const known = stocks.filter((item) => item.sector !== 'Equity')
  if (sum(known) < sum(stocks) / 2) return { ...base, status: 'unavailable', reading: '—', summary: 'Your statement does not name sectors.', holdings: [] }
  const sectors = new Map<string, Item[]>()
  for (const item of known) sectors.set(item.sector, [...sectors.get(item.sector) ?? [], item])
  const [name, items] = [...sectors].sort((a, b) => sum(b[1]) - sum(a[1]))[0]
  const weight = items.reduce((total, item) => total + item.weight, 0)
  return {
    ...base, status: band(weight, BANDS.sector), reading: share(weight), summary: `${name} is your largest sector.`,
    holdings: items.sort((a, b) => b.value - a.value).map((item) => ({ id: item.id, name: item.name, detail: share(item.weight) })),
  }
}

function behindMarket(items: Item[], spans: readonly HoldingSpan[], nifty: readonly HistoryPoint[], loading: boolean): HealthCheck | null {
  const comparable = items.filter(({ position, type }) => type !== 'other' && !OTHER_MARKETS.test(`${position.name} ${position.category ?? ''} ${position.subCategory ?? ''}`))
  if (!comparable.length) return null
  const base = { id: 'behind-market' as const, label: 'Behind the market', about: `Share of value in holdings that trail NIFTY 50 by ${LAG_POINTS} points or more over the past year. To watch from 25%, high from 50%. Uses price changes, not your own buy dates. Gold, debt, overseas and payout funds are left out.` }
  const byId = new Map(spans.map((span) => [span.positionId, span]))
  const compared = comparable.flatMap((item) => {
    const span = byId.get(item.id)
    if (!span || Date.parse(span.to.date) - Date.parse(span.from.date) < YEAR_DAYS * DAY_MS) return []
    const start = closeOn(nifty, span.from.date), end = closeOn(nifty, span.to.date)
    if (!start || !end) return []
    return [{ ...item, gap: (span.to.close / span.from.close - end / start) * 100 }]
  })
  if (!compared.length) return { ...base, status: 'unavailable', reading: '—', summary: loading ? 'Loading a year of prices…' : 'A year of prices is not available yet.', holdings: [] }
  const behind = compared.filter((item) => item.gap <= -LAG_POINTS).sort((a, b) => a.gap - b.gap)
  const weight = sum(behind) / sum(compared) * 100
  const missing = comparable.length - compared.length
  return {
    ...base, status: band(weight, BANDS.lag), reading: behind.length ? share(weight) : 'None',
    summary: `${behind.length ? 'Share of value: ' : ''}${behind.length} of ${count(compared.length, 'holding')} trail${behind.length === 1 ? 's' : ''} NIFTY 50 by ${LAG_POINTS}+ points.${missing ? ` ${missing} without a year of prices.` : ''}`,
    holdings: behind.map((item) => ({ id: item.id, name: item.name, detail: `${Math.abs(item.gap).toFixed(0)} points behind` })),
  }
}

function surveillance(stocks: Item[], reference: HealthReference | null, loading: boolean): HealthCheck {
  const base = { id: 'surveillance' as const, label: 'NSE surveillance', about: 'NSE lists stocks with unusual price moves, weak finances or an insolvency case, and may ask for more margin or limit trading. Early stages are to watch; later stages and insolvency are high.' }
  if (!reference?.flags) return { ...base, status: 'unavailable', reading: '—', summary: loading ? 'Checking NSE’s lists…' : 'NSE’s lists could not be read.', holdings: [] }
  const byIsin = new Map(reference.flags.map((flag) => [flag.isin, flag]))
  const bySymbol = new Map(reference.flags.map((flag) => [flag.symbol, flag]))
  const checked = stocks.filter(({ position }) => position.isin || symbolOf(position))
  if (!checked.length) return { ...base, status: 'unavailable', reading: '—', summary: 'Your stocks have no NSE identity to check.', holdings: [] }
  const flagged = checked.flatMap((item) => {
    const flag = byIsin.get(item.position.isin?.toUpperCase() ?? '') ?? bySymbol.get(symbolOf(item.position) ?? '')
    return flag ? [{ ...item, flag }] : []
  }).sort((a, b) => ORDER[a.flag.level] - ORDER[b.flag.level] || b.value - a.value)
  return {
    ...base, status: flagged[0]?.flag.level ?? 'good', reading: flagged.length ? count(flagged.length, 'stock') : 'None',
    summary: flagged.length ? `${flagged[0].name}${flagged.length > 1 ? ` and ${flagged.length - 1} more` : ''} on NSE’s watch lists.` : `None of your ${count(checked.length, 'stock')} ${checked.length === 1 ? 'is' : 'are'} on NSE’s watch lists.`,
    holdings: flagged.map((item) => ({ id: item.id, name: item.name, detail: item.flag.label })),
  }
}

function earnings(stocks: Item[], reference: HealthReference | null, loading: boolean): HealthCheck {
  const ratios = new Map(Object.entries(reference?.earnings?.companies ?? {}))
  const base = { id: 'earnings' as const, label: 'Price vs earnings', about: 'What you pay for ₹1 of your companies’ yearly profit (P/E), next to NIFTY 50. To watch from 1.25 times NIFTY 50, high from 1.75 times. A high figure can also mean fast growth. Companies without a profit figure are left out.' }
  const source = reference?.earnings
  if (!source) return { ...base, status: 'unavailable', reading: '—', summary: loading ? 'Loading company earnings…' : 'NSE’s earnings figures could not be read.', holdings: [] }
  const rated = stocks.flatMap((item) => {
    const symbol = symbolOf(item.position)
    const ratio = symbol ? ratios.get(symbol) : undefined
    return ratio ? [{ ...item, ratio }] : []
  })
  if (sum(rated) < sum(stocks) / 2) return { ...base, status: 'unavailable', reading: '—', summary: 'Most of your stocks have no earnings figure on NSE.', holdings: [] }
  // Total price over total profit: averaging the ratios would let one tiny profit distort the answer.
  const ratio = sum(rated) / rated.reduce((total, item) => total + item.value / item.ratio, 0)
  const missing = stocks.length - rated.length
  return {
    ...base, status: band(ratio / source.index, BANDS.earnings), reading: `P/E ${ratio.toFixed(1)}`,
    summary: `NIFTY 50 is at ${source.index.toFixed(1)}.${missing ? ` ${count(missing, 'stock')} left out.` : ''}`,
    holdings: rated.sort((a, b) => b.ratio - a.ratio).map((item) => ({ id: item.id, name: item.name, detail: item.ratio.toFixed(1) })),
  }
}

function fundPlans(funds: Item[]): HealthCheck {
  const base = { id: 'fund-plans' as const, label: 'Fund plans', about: 'Regular plans pay a commission out of your money every year. Direct plans of the same fund do not. Switching can bring tax or an exit load, so check both first.' }
  const plans = funds.map((item) => ({ ...item, plan: fundPlan(item.position.name || item.position.ticker) ?? fundPlan(item.position.mfScheme?.name ?? '') }))
  const regular = plans.filter((item) => item.plan === 'regular').sort((a, b) => b.value - a.value)
  const unknown = plans.filter((item) => !item.plan).length
  if (!regular.length && unknown) return { ...base, status: 'unavailable', reading: '—', summary: `${count(unknown, 'fund')} ${unknown === 1 ? 'does' : 'do'} not name a plan.`, holdings: [] }
  return {
    ...base, status: regular.length ? 'watch' : 'good', reading: regular.length ? `${regular.length} Regular` : 'All Direct',
    summary: regular.length ? `${share(sum(regular) / sum(funds) * 100)} of your fund money pays a commission.` : `${count(funds.length, 'fund')}, no yearly commission.`,
    holdings: regular.map((item) => ({ id: item.id, name: item.name, detail: 'Regular plan' })),
  }
}

/** Checks that do not apply to these holdings are left out; ones that apply but cannot be read say so. */
export function buildPortfolioHealth({ snapshot, positions: corrected = snapshot.positions, reference, referenceLoading, spans, nifty, historyLoading }: {
  snapshot: HealthSnapshot
  /** Holdings with their type corrected, such as an ETF a statement lists among stocks. */
  positions?: Position[]
  reference: HealthReference | null
  referenceLoading: boolean
  spans: readonly HoldingSpan[]
  nifty: readonly HistoryPoint[]
  historyLoading: boolean
}): HealthCheck[] {
  const positions = new Map(corrected.map((position) => [position.id, position]))
  const items = snapshot.contributions.flatMap((item): Item[] => {
    const position = positions.get(item.id)
    return position && item.priced && item.value > 0 ? [{ ...item, type: position.type, position, name: shortHoldingName(instrumentLabel(position)) }] : []
  })
  const stocks = items.filter((item) => item.type === 'stock')
  const funds = items.filter((item) => item.type === 'mutual-fund')
  const market = behindMarket(items, spans, nifty, historyLoading)
  return [
    ...(stocks.length ? [biggestStock(stocks), biggestSector(stocks)] : []),
    ...(market ? [market] : []),
    ...(stocks.length ? [surveillance(stocks, reference, referenceLoading), earnings(stocks, reference, referenceLoading)] : []),
    ...(funds.length ? [fundPlans(funds)] : []),
  ].sort((a, b) => ORDER[a.status] - ORDER[b.status])
}
