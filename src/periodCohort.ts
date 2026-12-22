import { calculateHoldingMarketMoves, holdingMovePeriod, type HoldingMarketMove, type HoldingPriceHistories } from './holdingMarketMoves'
import type { Position } from './types'

const DAY = 86_400_000

export interface PeriodCohort {
  opening: string
  closing: string
  /** Dates from opening to closing on which every covered holding has a close. */
  dates: string[]
  moves: HoldingMarketMove[]
  /** Closes by date, in the same order as `moves`. */
  prices: Map<string, number>[]
  total: number
  coverage: { covered: number; total: number }
  /** Value of the covered holdings, at today's quantities, on one of `dates`. */
  valueOn: (date: string) => number
}

function priceMap(points: HoldingPriceHistories[string], through: string) {
  return new Map(points.filter((point) => {
    const at = Date.parse(`${point.date}T00:00:00Z`)
    return /^\d{4}-\d{2}-\d{2}$/.test(point.date) && Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === point.date
      && point.date <= through && Number.isFinite(point.close) && point.close >= 0
  }).map((point) => [point.date, point.close]))
}

/** One fixed set of holdings, priced on the same opening and closing dates. Null when the prices cannot support that. */
export function periodCohort(positions: Position[], histories: HoldingPriceHistories, period: { from: string; through: string }): PeriodCohort | null {
  if (!positions.length || !holdingMovePeriod('custom', period.from, period.through)) return null
  const result = calculateHoldingMarketMoves(positions, {}, histories, period.from, period.through)
  const available = result.rows.filter((row) => row.through >= period.from)
  if (!available.length) return null
  const prices = available.map((row) => priceMap(histories[row.key] ?? [], period.through))
  const dates = [...prices[0].keys()].filter((date) => prices.every((closes) => closes.has(date))).sort()
  const earliest = new Date(Date.parse(`${period.from}T00:00:00Z`) - 8 * DAY).toISOString().slice(0, 10)
  const opening = dates.filter((date) => date < period.from && date >= earliest && prices.every((closes) => closes.get(date)! > 0)).slice(-1)[0]
  const closing = dates.filter((date) => date >= period.from).slice(-1)[0]
  if (!opening || !closing || Date.parse(`${period.through}T00:00:00Z`) - Date.parse(`${closing}T00:00:00Z`) > 7 * DAY) return null
  // The feed has no corporate-action metadata. Omit ambiguous discontinuities.
  if (prices.some((closes) => {
    const ordered = [...closes].filter(([date]) => date >= opening && date <= closing).sort(([a], [b]) => a.localeCompare(b))
    return ordered.some(([date, close], index) => index > 0 && Date.parse(date) - Date.parse(ordered[index - 1][0]) <= 4 * DAY
      && ordered[index - 1][1] > 0 && Math.abs(close / ordered[index - 1][1] - 1) > .25)
  })) return null
  const moves = available.map((row, index) => {
    const openingPrice = prices[index].get(opening)!
    const closingPrice = prices[index].get(closing)!
    return { ...row, from: opening, through: closing, openingPrice, closingPrice, value: row.quantity * closingPrice, change: row.quantity * (closingPrice - openingPrice), changePct: (closingPrice / openingPrice - 1) * 100 }
  })
  const valueOn = (date: string) => moves.reduce((sum, row, index) => sum + row.quantity * prices[index].get(date)!, 0)
  if (!(valueOn(opening) > 0)) return null
  return { opening, closing, dates: dates.filter((date) => date >= opening && date <= closing), moves, prices, total: result.totalCount, coverage: { covered: moves.length, total: result.totalCount }, valueOn }
}
