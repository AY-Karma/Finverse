import { isRegularMarketOpen } from './marketCalendar'

const DAY_MS = 24 * 60 * 60 * 1000
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** One spell from a high until the value was back at it; the last one is open while the value is still below. */
export interface BelowPeakSpell { from: number; to: number; days: number; open: boolean }

interface RiskPoint {
  at: number
  value: number
  isCurrent?: boolean
}

function calendarDay(at: number): number {
  return Math.floor((at + IST_OFFSET_MS) / DAY_MS)
}

function consecutiveCloses(previous: RiskPoint, point: RiskPoint): boolean {
  if (previous.isCurrent || point.isCurrent) return false
  const previousDay = calendarDay(previous.at)
  const day = calendarDay(point.at)
  if (day <= previousDay) return false
  for (let missing = previousDay + 1; missing < day; missing += 1) {
    if (isRegularMarketOpen(new Date(missing * DAY_MS + 12 * 3600000 - IST_OFFSET_MS))) return false
  }
  return true
}

/** Drawdown uses every observation; session statistics use consecutive daily closes only. */
export function calculatePortfolioRisk(points: readonly RiskPoint[]) {
  let peak = 0
  let peakAt: number | null = null
  let worst = 0
  let worstAt: number | null = null
  let worstPeakAt: number | null = null
  const sessions: { at: number; change: number }[] = []
  const spells: BelowPeakSpell[] = []
  let belowSince: number | null = null
  const endSpell = (from: number, to: number, open: boolean) => spells.push({ from, to, days: calendarDay(to) - calendarDay(from), open })
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1]
    if (previous?.value > 0 && consecutiveCloses(previous, point)) sessions.push({ at: point.at, change: (point.value - previous.value) / previous.value })
    if (point.value < peak) belowSince ??= peakAt
    else if (belowSince != null) {
      endSpell(belowSince, point.at, false)
      belowSince = null
    }
    if (point.value >= peak) {
      peak = point.value
      peakAt = point.at
    }
    const drawdown = peak > 0 ? ((point.value - peak) / peak) * 100 : 0
    if (drawdown < worst) {
      worst = drawdown
      worstAt = point.at
      worstPeakAt = peakAt
    }
  }
  const returns = sessions.map((session) => session.change)
  const average = returns.length ? returns.reduce((sum, item) => sum + item, 0) / returns.length : 0
  const variance = returns.length > 1 ? returns.reduce((sum, item) => sum + (item - average) ** 2, 0) / (returns.length - 1) : null
  const latest = points[points.length - 1]
  if (belowSince != null && latest) endSpell(belowSince, latest.at, true)
  const currentValue = latest?.value ?? peak
  const daysBelowPeak = peak > 0 && peakAt != null && latest
    ? Math.max(0, calendarDay(latest.at) - calendarDay(peakAt))
    : null
  const downSessions = returns.filter((value) => value < 0).length
  return {
    worst,
    current: peak > 0 ? ((currentValue - peak) / peak) * 100 : 0,
    peakValue: peak,
    peakAt,
    currentValue,
    daysBelowPeak,
    historyDays: latest ? Math.max(0, calendarDay(latest.at) - calendarDay(points[0].at)) : 0,
    downSessions,
    observedSessions: returns.length,
    dailyReturns: returns,
    sessions,
    belowPeakSpells: spells,
    downSessionPct: returns.length ? downSessions / returns.length * 100 : null,
    volatility: variance == null ? null : Math.sqrt(variance) * Math.sqrt(252) * 100,
    worstAt,
    worstPeakAt,
  }
}
