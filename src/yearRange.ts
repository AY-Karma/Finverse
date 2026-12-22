import { useEffect, useMemo, useState } from 'react'
import { instrumentLabel, shortHoldingName } from './instruments'
import { marketData } from './marketData'
import type { HistoryPoint } from './live'
import type { LiveQuote, Position } from './types'
import { hasSupportedValuationCurrency, quoteKey } from './valuation'

const DAY_MS = 24 * 60 * 60 * 1000
/** The same window the performance chart asks for, so both share one saved download a day. */
const WINDOW_DAYS = 366
/** A holding listed more recently than this has no full year to compare with. */
const LATE_START_DAYS = 35
/** Liquid and debt funds creep up daily and always sit at a high, which says nothing. */
const MIN_RANGE_PCT = 10
const MAX_HOLDINGS = 40
const AT_EDGE_PCT = 0.05

interface ClosingRange { low: number; high: number; last: number }
export interface YearRange {
  id: string
  label: string
  edge: 'high' | 'low'
  /** Distance from the nearer edge, as a percentage of it. */
  distance: number
  /** Where the price sits between the low (0) and the high (100). */
  position: number
}

/** The lowest and highest close over a full year, or null when the history is too short or too flat to be useful. */
export function closingRange(points: HistoryPoint[], from: number): ClosingRange | null {
  const valid = points.filter((point) => Number.isFinite(point.close) && point.close > 0)
  if (valid.length < 2 || Date.parse(valid[0].date) > from + LATE_START_DAYS * DAY_MS) return null
  const closes = valid.map((point) => point.close)
  return { low: Math.min(...closes), high: Math.max(...closes), last: closes[closes.length - 1] }
}

export function describeYearRange(range: ClosingRange, price = range.last): Pick<YearRange, 'edge' | 'distance' | 'position'> | null {
  const low = Math.min(range.low, price), high = Math.max(range.high, price)
  if ((high - low) / low * 100 < MIN_RANGE_PCT) return null
  const belowHigh = (high - price) / high * 100, aboveLow = (price - low) / low * 100
  const edge = belowHigh <= aboveLow ? 'high' : 'low'
  return { edge, distance: edge === 'high' ? belowHigh : aboveLow, position: (price - low) / (high - low) * 100 }
}

export function yearRangeText({ edge, distance }: Pick<YearRange, 'edge' | 'distance'>): string {
  return distance < AT_EDGE_PCT ? `At ${edge}` : `${distance.toFixed(1)}% ${edge === 'high' ? 'below high' : 'above low'}`
}

/** Holdings ordered by how close they are to their 1-year high or low. Prices come from the daily saved history. */
export function useYearRanges(positions: Position[], quotes: Record<string, LiveQuote>, enabled: boolean): YearRange[] {
  const holdings = useMemo(() => {
    const byKey = new Map<string, Position>()
    for (const position of [...positions].sort((a, b) => b.invested - a.invested)) {
      if (position.quantity > 0 && !position.identityIssue && hasSupportedValuationCurrency(position) && !byKey.has(quoteKey(position))) byKey.set(quoteKey(position), position)
    }
    return [...byKey].slice(0, MAX_HOLDINGS)
  }, [positions])
  const [ranges, setRanges] = useState(() => new Map<string, ClosingRange>())
  const listed = holdings.map(([key]) => key).join('|')

  useEffect(() => {
    if (!enabled || !holdings.length) return
    const controller = new AbortController()
    const to = new Date(), from = new Date(to.getTime() - WINDOW_DAYS * DAY_MS)
    void Promise.all(holdings.map(async ([key, position]) => {
      try {
        const range = closingRange(await marketData.history(position, from, to, controller.signal), from.getTime())
        return range && [key, range] as const
      } catch {
        return null
      }
    })).then((found) => { if (!controller.signal.aborted) setRanges(new Map(found.filter((item) => item !== null))) })
    return () => controller.abort()
  // Prices and quantities change often; only a different set of holdings needs different history.
  }, [enabled, listed])

  return useMemo(() => !enabled ? [] : holdings.flatMap(([key, position]) => {
    const range = ranges.get(key)
    const reading = range && describeYearRange(range, quotes[key]?.price > 0 ? quotes[key].price : undefined)
    return reading ? [{ id: position.id, label: position.type === 'mutual-fund' ? shortHoldingName(position.name) : instrumentLabel(position), ...reading }] : []
  }).sort((a, b) => a.distance - b.distance), [enabled, holdings, ranges, quotes])
}
