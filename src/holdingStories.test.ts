import { describe, expect, it } from 'vitest'
import { breakevenStory, buildHoldingStories, weightStory, type HoldingStoryContent } from './holdingStories'
import { shortHoldingName } from './instruments'
import { investmentWorkspace } from './investmentWorkspace'
import type { MarketStory } from './marketStories'
import type { Position } from './types'
import { quoteKey } from './valuation'
import { storyTreemap } from './views/storyTreemap'

const monthly = { from: '2026-10-01', through: '2026-10-16', label: 'Monthly' }
/** 30 Sep, then every NSE session to 16 Oct 2026 (2 Oct is a holiday). */
const dates = ['2026-09-30', ...[1, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16].map((day) => `2026-10-${String(day).padStart(2, '0')}`)]
const holding = (ticker: string, patch: Partial<Position> = {}): Position => ({ id: ticker, ticker, name: ticker, type: 'stock', exchange: 'NSE', currency: 'INR', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100, ...patch })
const snapshot = (positions: Position[]) => investmentWorkspace.readSnapshot({ folios: [{ id: 'a', name: 'Account', importedAt: 1, positions }], quotes: {} })
const series = (closes: number[], skip: string[] = []) => dates.map((date, index) => ({ date, close: closes[index] })).filter((point) => !skip.includes(point.date))
const content = <Kind extends HoldingStoryContent['kind']>(story: MarketStory | undefined, kind: Kind) => {
  if (story?.holding?.kind !== kind) throw new Error(`Expected a ${kind} story`)
  return story.holding as Extract<HoldingStoryContent, { kind: Kind }>
}

const AAA = [100, 102, 104, 106, 104, 106, 108, 110, 108, 106, 108, 110]
const BBB = [100, 98, 96, 94, 95, 96, 97, 98, 99, 101, 103, 104]
const CCC = [100, 101, 103, 105, 104, 102, 100, 99, 98, 97, 96, 95]
const positions = [holding('AAA', { quantity: 2 }), holding('BBB'), holding('CCC')]
const histories = Object.fromEntries(positions.map((position, index) => [quoteKey(position), series([AAA, BBB, CCC][index])]))
const nifty = (closes: number[], skip: string[] = []) => [{ label: 'NIFTY 50', points: series(closes, skip) }]
const flat = dates.map((_, index) => 200 + (index === dates.length - 1 ? 2 : 0))

describe('holding stories', () => {
  it('compares holdings with NIFTY 50 between the same two closes', () => {
    const { versus } = buildHoldingStories(snapshot(positions), histories, monthly, nifty(flat))
    const data = content(versus, 'versus')
    // Two AAA, one BBB and one CCC: 400 becomes 2 × 110 + 104 + 95 = 419.
    expect(data.points[0]).toEqual({ date: '2026-09-30', mine: 0, index: 0 })
    expect(data.points.at(-1)?.mine).toBeCloseTo(4.75)
    expect(data.points.at(-1)?.index).toBeCloseTo(1)
    expect(data.gap).toBeCloseTo(3.75)
    expect(data.days).toBe(11)
    // The holdings rose on 8 days, but on the last one the index gained 1.00% against their 0.96%.
    expect(data.daysAhead).toBe(7)
    expect(versus?.title).toBe('You gained more than NIFTY 50.')
  })

  it('omits the comparison when the index misses an endpoint or too few holdings are covered', () => {
    expect(buildHoldingStories(snapshot(positions), histories, monthly, nifty(flat, ['2026-10-16'])).versus).toBeUndefined()
    expect(buildHoldingStories(snapshot(positions), histories, monthly, []).versus).toBeUndefined()
    const partial = buildHoldingStories(snapshot([...positions, holding('NEW')]), histories, monthly, nifty(flat))
    expect(partial.versus).toBeUndefined()
    expect(partial.calendar).toBeUndefined()
    expect(content(partial.map, 'map').coverage).toEqual({ covered: 3, total: 4 })
  })

  it('sizes the map by value and folds small holdings into one tile', () => {
    const { map } = buildHoldingStories(snapshot(positions), histories, monthly)
    expect(map?.title).toBe('2 of 3 holdings rose.')
    expect(content(map, 'map').tiles.map((tile) => [tile.label, tile.value])).toEqual([['AAA', 220], ['BBB', 104], ['CCC', 95]])
    const many = [40, 30, 20, 1, 1, 1].map((quantity, index) => holding(`H${index}`, { quantity }))
    const manyMap = buildHoldingStories(snapshot(many), Object.fromEntries(many.map((position) => [quoteKey(position), series(AAA)])), monthly).map
    const tiles = content(manyMap, 'map').tiles
    expect(manyMap?.title).toBe('All 6 holdings rose.')
    expect(tiles).toHaveLength(4)
    expect(tiles.at(-1)).toMatchObject({ label: '3 others', value: 330 })
    expect(tiles.at(-1)?.changePct).toBeCloseTo(10)
    const equal = Array.from({ length: 30 }, (_, index) => holding(`E${index}`))
    const equalTiles = content(buildHoldingStories(snapshot(equal), Object.fromEntries(equal.map((position) => [quoteKey(position), series(AAA)])), monthly).map, 'map').tiles
    expect(equalTiles).toHaveLength(20)
    expect(equalTiles[0].label).toBe('11 others')
  })

  it('counts each trading day once and leaves days around a missing close blank', () => {
    const { calendar } = buildHoldingStories(snapshot(positions), histories, monthly)
    const data = content(calendar, 'calendar')
    expect(data.days.map((day) => day.date)).toEqual(dates.slice(1))
    expect(calendar?.title).toBe(`You closed higher on ${data.days.filter((day) => day.changePct! > 0).length} of 11 days.`)
    expect(data.run!.length).toBeGreaterThan(1)
    const gap = { ...histories, [quoteKey(positions[1])]: series(BBB, ['2026-10-08']) }
    const missing = content(buildHoldingStories(snapshot(positions), gap, monthly).calendar, 'calendar')
    expect(missing.days.filter((day) => day.changePct === null).map((day) => day.date)).toEqual(['2026-10-08', '2026-10-09'])
  })

  it('finds the clearest reversal and ignores holdings that stayed on one side', () => {
    const { turnaround } = buildHoldingStories(snapshot(positions), histories, monthly)
    // CCC peaked at +5% and finished at −5%; BBB went from −6% to +4%, a smaller crossing on its weaker side.
    expect(turnaround?.title).toBe('CCC gave its gains back.')
    expect(content(turnaround, 'turnaround')).toMatchObject({ extreme: { date: '2026-10-06' }, end: { date: '2026-10-16' } })
    const steady = [holding('AAA')]
    expect(buildHoldingStories(snapshot(steady), histories, monthly).turnaround).toBeUndefined()
    const riser = [holding('BBB')]
    expect(buildHoldingStories(snapshot(riser), histories, monthly).turnaround?.title).toBe('BBB turned it around.')
  })

  it('says nothing about a period whose prices look like a split', () => {
    const split = { ...histories, [quoteKey(positions[0])]: series(AAA.map((close, index) => index > 5 ? close / 2 : close)) }
    expect(buildHoldingStories(snapshot(positions), split, monthly, nifty(flat))).toEqual({})
  })

  it('states the rise needed to reach cost, not the fall from it', () => {
    const story = breakevenStory(snapshot([holding('DEEP', { lastPrice: 50 }), holding('NEAR', { lastPrice: 80 }), holding('ABOVE', { lastPrice: 120 }), holding('LEVEL')]), 'Portfolio')
    const data = content(story, 'breakeven')
    expect(story?.title).toBe('NEAR needs 25% to break even.')
    expect(data.rows).toEqual([{ label: 'NEAR', reached: 80, needed: 25, shortfall: 20 }, { label: 'DEEP', reached: 50, needed: 100, shortfall: 50 }])
    expect(data).toMatchObject({ below: 2, priced: 4 })
    expect(breakevenStory(snapshot([holding('ABOVE', { lastPrice: 120 })]), 'Portfolio')).toBeUndefined()
  })

  it('restates weight for the largest holdings and needs at least three', () => {
    const story = weightStory(snapshot([holding('SMALL'), holding('BIG', { quantity: 6, invested: 600 }), holding('MID', { quantity: 3, invested: 300 })]), 'Portfolio')
    expect(story?.title).toBe('BIG is 60% of your portfolio.')
    expect(content(story, 'weight').rows).toEqual([{ label: 'BIG', weight: 60 }, { label: 'MID', weight: 30 }, { label: 'SMALL', weight: 10 }])
    expect(weightStory(snapshot([holding('A'), holding('B')]), 'Portfolio')).toBeUndefined()
  })

  it('shortens fund names without touching company names', () => {
    expect(shortHoldingName('Parag Parikh Flexi Cap Fund - Direct Plan - Growth')).toBe('Parag Parikh Flexi Cap Fund')
    expect(shortHoldingName('Axis Small Cap Fund - Regular Plan - IDCW')).toBe('Axis Small Cap Fund')
    expect(shortHoldingName('Bajaj Auto Limited')).toBe('Bajaj Auto Limited')
    expect(shortHoldingName('Growth')).toBe('Growth')
  })

  it('lays out treemap tiles by area without overlap or overflow', () => {
    const values = [40, 25, 15, 10, 6, 4]
    const rects = storyTreemap(values, 100, 118)
    expect(rects).toHaveLength(6)
    rects.forEach((rect, index) => {
      expect(rect.width * rect.height / 100).toBeCloseTo(values[index])
      expect(rect.x + rect.width).toBeLessThanOrEqual(100.001)
      expect(rect.y + rect.height).toBeLessThanOrEqual(100.001)
      for (const other of rects.slice(index + 1)) {
        const overlap = Math.min(rect.x + rect.width, other.x + other.width) - Math.max(rect.x, other.x) > .001 && Math.min(rect.y + rect.height, other.y + other.height) - Math.max(rect.y, other.y) > .001
        expect(overlap).toBe(false)
      }
    })
    expect(storyTreemap([], 100, 118)).toEqual([])
  })
})
