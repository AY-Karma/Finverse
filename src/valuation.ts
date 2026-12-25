import { numberFormatter } from './formatters'
import type { Folio, LiveQuote, Position } from './types'
import { instrumentKey } from './instruments'

export interface Allocation {
  symbol: string
  value: number
  type: Position['type']
}

interface PortfolioStats {
  invested: number
  pricedInvested: number
  pricedCount: number
  unpricedCount: number
  valuationComplete: boolean
  currentValue: number
  pnl: number
  pnlPct: number
  allocations: Allocation[]
}

/** Only supported rupee amounts contribute to portfolio totals. */
export function hasSupportedValuationCurrency(position: Position): boolean {
  return !position.reportedCurrency && (position.currency == null || position.currency === 'INR')
    && (position.exchange == null || position.exchange === 'NSE' || position.exchange === 'BSE' || position.exchange === 'OTHER')
}

/** Stable key shared by imports, quote fetching, and every valuation view. */
export function quoteKey(position: Position): string {
  return instrumentKey(position)
}

function usableImportedPrice(position: Position): boolean {
  return position.lastPrice != null && Number.isFinite(position.lastPrice) && position.lastPrice >= 0
}

function statementDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const at = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value ? value : null
}

/** Add statement dates to read copies without changing stored rows. */
export function positionsWithStatementDates(folios: Folio[]): Position[] {
  return folios.flatMap((folio) => folio.positions.map((position) => ({
    ...position,
    priceAsOf: statementDate(folio.statement?.statementDate),
  })))
}

function importedPriceRow(rows: Position[]): Position | undefined {
  let selected: Position | undefined
  for (const row of rows) {
    if (!usableImportedPrice(row)) continue
    const date = statementDate(row.priceAsOf)
    const selectedDate = statementDate(selected?.priceAsOf)
    if (!selected || date && (!selectedDate || date > selectedDate)) selected = row
  }
  return selected
}

/** Native quote price or imported fallback; portfolio totals require supported currency handling. */
export function nativePrice(position: Position, quotes: Record<string, LiveQuote> = {}): number | null {
  const live = position.identityIssue ? undefined : quotes[quoteKey(position)]?.price
  if (live != null && Number.isFinite(live) && live >= 0) return live
  return usableImportedPrice(position) ? position.lastPrice : null
}

/** INR valuation prefers live quotes and excludes unsupported currencies. */
export function effectivePrice(position: Position, quotes: Record<string, LiveQuote> = {}): number | null {
  return hasSupportedValuationCurrency(position) ? nativePrice(position, quotes) : null
}

/** Merge compatible rows of the same listing or mutual-fund scheme
 *  so each holding is shown once. Quantities and invested amounts are summed;
 *  cost basis becomes the weighted average (invested ÷ units); merged XIRR is
 *  unavailable without dated cash flows; metadata keeps the first
 *  non-empty value. Conflicting identity metadata remains separate; descriptive
 *  metadata uses the first non-empty value in import order. Imported prices use
 *  the latest dated row with a usable price; ties and undated prices keep import order. */
const IDENTITY_FIELDS = ['type', 'exchange', 'currency', 'providerSymbol', 'isin'] as const

function groupPositions(positions: Position[]) {
  const groups = new Map<string, { rows: Position[]; identity: Partial<Position> }[]>()
  for (const p of positions) {
    const key = quoteKey(p)
    const candidates = groups.get(key) ?? []
    const existing = candidates.find(({ identity }) => IDENTITY_FIELDS.every((field) =>
      !p[field] || !identity[field] || identity[field] === p[field],
    ))
    if (existing) {
      existing.rows.push(p)
      existing.identity = { ...existing.identity, ...Object.fromEntries(IDENTITY_FIELDS.filter((field) => p[field]).map((field) => [field, p[field]])) }
    } else candidates.push({ rows: [p], identity: p })
    groups.set(key, candidates)
  }
  return groups
}

function combinedId(rows: Position[], conflictingGroups: number): string {
  if (rows.length === 1) return rows[0].id
  const identity = conflictingGroups > 1 ? ':' + IDENTITY_FIELDS.map((field) => rows.find((p) => p[field])?.[field] ?? '').join(':') : ''
  return `merged:${quoteKey(rows[0])}${identity}`
}

export function combinedPositionMembers(positions: Position[]): Map<string, Position[]> {
  const members = new Map<string, Position[]>()
  for (const candidates of groupPositions(positions).values()) {
    for (const { rows } of candidates) members.set(combinedId(rows, candidates.length), rows)
  }
  return members
}

export function combinePositions(positions: Position[]): Position[] {
  const groups = groupPositions(positions)
  const out: Position[] = []
  for (const candidates of groups.values()) for (const { rows } of candidates) {
    if (rows.length === 1) {
      out.push(rows[0])
      continue
    }
    const quantity = rows.reduce((s, p) => s + (Number.isFinite(p.quantity) ? p.quantity : 0), 0)
    const invested = rows.reduce((s, p) => s + (Number.isFinite(p.invested) ? p.invested : 0), 0)
    const first = rows[0]
    const priceRow = importedPriceRow(rows)
    out.push({
      ...first,
      id: combinedId(rows, candidates.length),
      ticker: first.ticker,
      name: rows.find((p) => (p.name ?? '').trim() !== '')?.name ?? first.name,
      type: first.type,
      quantity,
      buyPrice: quantity > 0 ? invested / quantity : first.buyPrice,
      lastPrice: priceRow?.lastPrice ?? null,
      priceAsOf: statementDate(priceRow?.priceAsOf),
      invested,
      amc: (rows.find((p) => (p.amc ?? '').trim() !== '') ?? first).amc,
      category: (rows.find((p) => (p.category ?? '').trim() !== '') ?? first).category,
      subCategory: (rows.find((p) => (p.subCategory ?? '').trim() !== '') ?? first).subCategory,
      folio: (rows.find((p) => (p.folio ?? '').trim() !== '') ?? first).folio,
      source: (rows.find((p) => (p.source ?? '').trim() !== '') ?? first).source,
      returns: rows.find((p) => p.returns != null)?.returns ?? first.returns,
      xirr: null,
      instrumentKey: quoteKey(first),
      exchange: rows.find((p) => p.exchange)?.exchange,
      currency: rows.find((p) => p.currency)?.currency,
      providerSymbol: rows.find((p) => p.providerSymbol)?.providerSymbol,
      isin: rows.find((p) => p.isin)?.isin,
      sector: rows.find((p) => p.sector?.trim())?.sector,
      industry: rows.find((p) => p.industry?.trim())?.industry,
    })
  }
  return out
}

export function isLiveQuote(position: Position, quotes: Record<string, LiveQuote>): boolean {
  return !position.identityIssue && hasSupportedValuationCurrency(position) && quoteKey(position) in quotes
}

/** The latest session move for a live quote; both parts are null when the holding uses an imported price. */
export function dailyPriceMove(position: Position, live: Record<string, LiveQuote>): { delta: number | null; pct: number | null } {
  const quote = isLiveQuote(position, live) ? live[quoteKey(position)] : undefined
  if (!quote || !Number.isFinite(quote.price) || quote.price < 0) return { delta: null, pct: null }
  const delta = quote.change != null && Number.isFinite(quote.change) ? quote.change : null
  const previous = delta == null ? null : quote.price - delta
  const pct = quote.changePct != null && Number.isFinite(quote.changePct)
    ? quote.changePct
    : delta != null && previous != null && previous > 0 ? delta / previous * 100 : null
  return { delta, pct }
}

export function positionValue(position: Position, quotes: Record<string, LiveQuote> = {}): number {
  const price = effectivePrice(position, quotes)
  return price == null ? 0 : price * position.quantity
}

export function positionPnl(position: Position, quotes: Record<string, LiveQuote> = {}): number | null {
  const price = effectivePrice(position, quotes)
  return price == null ? null : positionValue(position, quotes) - position.invested
}

export function positionPnlPct(position: Position, quotes: Record<string, LiveQuote> = {}): number | null {
  const pnl = positionPnl(position, quotes)
  return pnl == null || position.invested <= 0 ? null : (pnl / position.invested) * 100
}

export function computePortfolioStats(
  positions: Position[],
  quotes: Record<string, LiveQuote> = {},
): PortfolioStats {
  let invested = 0, pricedInvested = 0, currentValue = 0, pricedCount = 0
  const allocationsBySymbol = new Map<string, { value: number; type: Position['type'] }>()
  for (const position of positions) {
    if (hasSupportedValuationCurrency(position)) invested += position.invested
    const price = effectivePrice(position, quotes)
    if (price == null) continue
    const value = price * position.quantity
    pricedCount += 1
    pricedInvested += position.invested
    currentValue += value
    const previous = allocationsBySymbol.get(position.ticker)
    if (previous) previous.value += value
    else allocationsBySymbol.set(position.ticker, { value, type: position.type })
  }
  const allocations = Array.from(allocationsBySymbol, ([symbol, allocation]) => ({ symbol, ...allocation }))
    .sort((a, b) => b.value - a.value)
  const pnl = currentValue - pricedInvested
  return { invested, pricedInvested, currentValue, pnl, pnlPct: pricedInvested > 0 ? (pnl / pricedInvested) * 100 : 0,
    pricedCount, unpricedCount: positions.length - pricedCount, valuationComplete: pricedCount === positions.length, allocations }
}

const MINUS_SIGN = '\u2212'
const rupees = numberFormatter({ style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const wholeRupees = numberFormatter({ style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

/** Format rupee amounts using Indian digit grouping. */
export function formatCurrency(amount: number): string {
  const formatted = (Math.abs(amount) >= 1000 ? wholeRupees : rupees).format(amount)
  return amount < 0 ? formatted.replace('-', MINUS_SIGN) : formatted
}

export function formatPercent(value: number): string {
  return `${value >= 0 ? '+' : MINUS_SIGN}${Math.abs(value).toFixed(2)}%`
}

/** Zero is neither a gain nor a loss, so only positive values carry a plus sign. */
export function plusSign(value: number): string {
  return value > 0 ? '+' : ''
}

const signOf = (value: number) => value < 0 ? MINUS_SIGN : plusSign(value)

/** Below cost, the rise that recovers it; otherwise, the fall that would use up the profit. Percent of today's value. */
export function breakEvenGap(currentValue: number, cost: number): number | null {
  return currentValue > 0 ? Math.abs(cost - currentValue) / currentValue * 100 : null
}

/** Gain/loss class for a signed amount; zero and unknown stay neutral, matching plusSign. */
export function gainTone(value: number | null): '' | 'up' | 'down' {
  return value == null || value === 0 ? '' : value > 0 ? 'up' : 'down'
}

export function signedCurrency(value: number): string {
  return `${plusSign(value)}${formatCurrency(value)}`
}

export function signedPercent(value: number, digits = 2): string {
  return `${signOf(value)}${Math.abs(value).toFixed(digits)}%`
}

export function signedPoints(value: number, digits = 1): string {
  return `${signOf(value)}${Math.abs(value).toFixed(digits)} pts`
}
