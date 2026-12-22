import { describe, expect, it } from 'vitest'
import { calculatePortfolioRisk } from './portfolioRisk'

const point = (date: string, value: number) => ({ at: Date.parse(`${date}T00:00:00+05:30`), value })

describe('portfolio risk from observed closes', () => {
  it('keeps the dates and size of a recovered drawdown', () => {
    const history = [point('2026-09-21', 100), point('2026-09-22', 50), point('2026-09-23', 100)]
    expect(calculatePortfolioRisk(history)).toMatchObject({ worst: -50, current: 0, peakValue: 100, peakAt: history[2].at, currentValue: 100, daysBelowPeak: 0, worstAt: history[1].at, worstPeakAt: history[0].at })
  })

  it('keeps the exact peak and latest value behind the current drop', () => {
    const risk = calculatePortfolioRisk([point('2026-09-21', 12000.75), point('2026-09-22', 15000.5), point('2026-09-23', 13400.25)])
    expect(risk.peakValue).toBe(15000.5)
    expect(risk.currentValue).toBe(13400.25)
    expect(risk.current).toBeCloseTo((13400.25 - 15000.5) / 15000.5 * 100)
  })

  it('lists every wait for a new high and leaves the last one open while still below it', () => {
    const history = [point('2026-09-14', 100), point('2026-09-15', 95), point('2026-09-17', 101), point('2026-09-18', 102), point('2026-09-21', 90), point('2026-09-23', 99)]
    const risk = calculatePortfolioRisk(history)
    expect(risk.belowPeakSpells).toEqual([
      { from: history[0].at, to: history[2].at, days: 3, open: false },
      { from: history[3].at, to: history[5].at, days: 5, open: true },
    ])
    expect(risk.daysBelowPeak).toBe(5)
    expect(calculatePortfolioRisk([point('2026-09-21', 100), point('2026-09-22', 101)]).belowPeakSpells).toEqual([])
  })

  it('counts IST calendar days below peak, including weekends', () => {
    const history = [
      { at: Date.parse('2026-09-25T23:50:00+05:30'), value: 100 },
      { at: Date.parse('2026-09-28T00:10:00+05:30'), value: 90 },
    ]
    expect(calculatePortfolioRisk(history)).toMatchObject({ daysBelowPeak: 3, historyDays: 3 })
  })

  it('leaves history-based readings unavailable without a positive peak or observed sessions', () => {
    expect(calculatePortfolioRisk([])).toMatchObject({ peakAt: null, daysBelowPeak: null, downSessions: 0, observedSessions: 0, downSessionPct: null })
    expect(calculatePortfolioRisk([point('2026-09-21', 0)])).toMatchObject({ daysBelowPeak: null, downSessionPct: null })
  })

  it('annualizes consecutive closes across a weekend and a known NSE holiday', () => {
    const history = [point('2026-09-30', 100), point('2026-10-01', 110), point('2026-10-05', 99)]
    // Daily returns of +10% and -10%, with sample standard deviation sqrt(0.02).
    expect(calculatePortfolioRisk(history).volatility).toBeCloseTo(Math.sqrt(0.02 * 252) * 100)
    expect(calculatePortfolioRisk(history)).toMatchObject({ downSessions: 1, observedSessions: 2, downSessionPct: 50 })
  })

  it('excludes multi-session gaps and the latest app valuation from daily volatility', () => {
    const closes = [point('2026-09-21', 100), point('2026-09-22', 110), point('2026-09-23', 99)]
    const expected = calculatePortfolioRisk(closes).volatility
    expect(calculatePortfolioRisk([...closes, point('2026-09-29', 500)]).volatility).toBe(expected)
    expect(calculatePortfolioRisk([...closes, { ...point('2026-09-24', 500), isCurrent: true }]).volatility).toBe(expected)
    expect(calculatePortfolioRisk([...closes, point('2026-09-29', 500), { ...point('2026-09-30', 250), isCurrent: true }, point('2026-10-01', 100)])).toMatchObject({ downSessions: 1, observedSessions: 2, downSessionPct: 50 })
  })

})
