import { describe, expect, it } from 'vitest'
import { investmentWorkspace } from './investmentWorkspace'
import type { StoryEdition } from './recapSchedule'
import type { Position } from './types'
import { quoteKey } from './valuation'
import { buildWeeklyStories } from './weeklyStories'

const edition: StoryEdition = { id: 'weekly', key: 'weekly:2026-11-02', label: 'Weekly', from: '2026-11-02', through: '2026-11-06' }
const holding = (ticker: string, sector: string, quantity = 1): Position => ({ id: ticker, ticker, name: `${ticker} Limited`, type: 'stock', exchange: 'NSE', currency: 'INR', quantity, buyPrice: 100, invested: quantity * 100, lastPrice: 999, sector })
const positions = [holding('AAA', 'Technology', 2), holding('BBB', 'Technology'), holding('CCC', 'Healthcare')]
const snapshot = (holdings = positions) => investmentWorkspace.readSnapshot({ folios: [{ id: 'a', name: 'Account', importedAt: 1, positions: holdings }], quotes: {} })
const histories = () => Object.fromEntries(positions.map((position, index) => [quoteKey(position), [{ date: '2026-10-30', close: 100 }, { date: '2026-11-06', close: [110, 90, 80][index] }]]))

describe('weekly-exclusive stories', () => {
  it('ranks sector INR impact at current quantities on matching dates, rather than index returns or allocation', () => {
    const stories = buildWeeklyStories(snapshot(), histories(), edition)
    expect(stories).toHaveLength(1)
    expect(stories[0]).toMatchObject({ kind: 'weekly-sectors', title: 'Healthcare weighed on the week.', weekly: {
      net: -10, covered: 3, total: 3, from: '2026-10-30', through: '2026-11-06',
      sectors: [{ label: 'Healthcare', change: -20, changePct: -20 }, { label: 'Technology', change: 10 }],
    } })
    const content = stories[0].weekly!
    expect(content.sectors[1].changePct).toBeCloseTo(10 / 300 * 100)
    expect(stories[0].note).toContain('not sector indices')
  })

  it('omits flat, unmatched or insufficient sector observations', () => {
    expect(buildWeeklyStories(snapshot(), {}, edition)).toEqual([])
    const unmatched = histories()
    unmatched[quoteKey(positions[1])][1].date = '2026-11-05'
    expect(buildWeeklyStories(snapshot(), unmatched, edition)).toEqual([])
    const flat = Object.fromEntries(positions.map((position) => [quoteKey(position), [{ date: '2026-10-30', close: 100 }, { date: '2026-11-06', close: 100 }]]))
    expect(buildWeeklyStories(snapshot(), flat, edition)).toEqual([])
    expect(buildWeeklyStories(snapshot(positions.map((position) => ({ ...position, sector: 'Technology' }))), histories(), edition)).toEqual([])
  })
})
