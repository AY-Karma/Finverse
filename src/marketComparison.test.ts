import { describe, expect, it } from 'vitest'
import { COMPARISON_PERIODS, comparisonScale, daysAhead, describeComparison, historyForPeriod, periodAvailable } from './marketComparison'

const DAY = 24 * 60 * 60 * 1000
const now = Date.UTC(2026, 10, 20)
const history = [400, 200, 100, 20, 0].map((daysAgo) => ({ at: now - daysAgo * DAY }))

describe('comparison periods', () => {
  it('keeps only the points inside the window, and everything for all', () => {
    expect(historyForPeriod(history, '1m', now)).toHaveLength(2)
    expect(historyForPeriod(history, '6m', now)).toHaveLength(3)
    expect(historyForPeriod(history, 'all', now)).toBe(history)
  })

  it('offers a window only when the history reaches back to its start', () => {
    expect(COMPARISON_PERIODS.map((period) => periodAvailable(history, period.id, now))).toEqual([true, true, true, true, true])
    expect(periodAvailable(history.slice(2), '1y', now)).toBe(false)
    expect(periodAvailable(history.slice(2), '6m', now)).toBe(false)
    expect(periodAvailable(history.slice(2), 'all', now)).toBe(true)
  })
})

describe('describeComparison', () => {
  it.each([
    [-8, -1, 'You fell more than NIFTY 50', '7.0 points', 'down'],
    [12, 5, 'You gained more than NIFTY 50', '7.0 points', 'up'],
    [4, -3, 'You rose while NIFTY 50 fell', '7.0 points', 'up'],
    [0, -3, 'You were flat while NIFTY 50 fell', '3.0 points', 'up'],
    [10, 10, 'In line with NIFTY 50', null, ''],
  ])('%s vs %s', (mine, theirs, text, points, tone) => {
    expect(describeComparison(mine, theirs, 'NIFTY 50')).toEqual({ text, points, tone })
  })
})

describe('comparison bars and days', () => {
  it('draws both returns from zero on one scale, whichever way they went', () => {
    expect([8, 4, 0].map(comparisonScale(8, 4))).toEqual([{ start: 0, size: 100 }, { start: 0, size: 50 }, { start: 0, size: 0 }])
    expect([-3, 1, 0].map(comparisonScale(-3, 1))).toEqual([{ start: 0, size: 75 }, { start: 75, size: 25 }, { start: 75, size: 0 }])
    expect([-4, -1].map(comparisonScale(-4, -1))).toEqual([{ start: 0, size: 100 }, { start: 75, size: 25 }])
    expect(comparisonScale(0, 0)(0)).toEqual({ start: 0, size: 0 })
  })

  it('counts only later days on which both have a price', () => {
    expect(daysAhead([{ portfolio: 0, benchmark: 0 }, { portfolio: 2, benchmark: 1 }, { portfolio: 3 }, { portfolio: 1, benchmark: 1 }, { portfolio: 0, benchmark: 1 }])).toEqual({ count: 1, total: 3 })
    expect(daysAhead([{ portfolio: 0 }, { portfolio: 2 }])).toEqual({ count: 0, total: 0 })
  })
})
