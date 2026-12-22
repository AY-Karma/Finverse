import { describe, expect, it } from 'vitest'
import { investmentWorkspace } from './investmentWorkspace'
import { buildRecapStories } from './recapStories'
import type { PeriodPositioning } from './periodPositioning'
import type { StoryEdition } from './recapSchedule'
import type { Folio, Position } from './types'
import { quoteKey } from './valuation'

const monthly: StoryEdition = { id: 'monthly', key: 'monthly:2026-10', label: 'Monthly', from: '2026-10-01', through: '2026-10-31' }
const weekly: StoryEdition = { id: 'weekly', key: 'weekly:2026-11-02', label: 'Weekly', from: '2026-11-02', through: '2026-11-06' }
const position = (ticker: string, quantity = 1): Position => ({ id: ticker, ticker, name: ticker, type: 'stock', exchange: 'NSE', currency: 'INR', quantity, buyPrice: 100, invested: 100 * quantity, lastPrice: 110 })
const folio = (positions: Position[], patch: Partial<Folio> = {}): Folio => ({ id: 'folio', name: 'Main account', importedAt: 1, positions, ...patch })
const snapshot = (folios: Folio[]) => investmentWorkspace.readSnapshot({ folios, quotes: {} })

describe('recap story sequence', () => {
  it('keeps Monthly contribution insight distinct from Weekly sessions and prioritizes a recorded monthly update', () => {
    const positions = [position('AAA'), position('BBB'), position('CCC')]
    const dates = ['2026-09-30', ...[1, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 19, 21, 22, 23, 26, 27, 28, 29, 30].map((day) => `2026-10-${String(day).padStart(2, '0')}`)]
    const closes = dates.map((_, index) => index < dates.length - 3 ? [100, 100, 100] : index === dates.length - 3 ? [110, 120, 90] : index === dates.length - 2 ? [110, 120, 89] : [111, 121, 89])
    const histories = Object.fromEntries(positions.map((holding, index) => [quoteKey(holding), dates.map((date, day) => ({ date, close: closes[day][index] }))]))
    const current = snapshot([folio(positions)])
    expect(buildRecapStories(current, histories, monthly, '2026-11-07').map((story) => story.kind)).toEqual(['bridge', 'calendar', 'winners', 'laggards'])
    const changed = snapshot([folio(positions, {
      statement: { id: 'current', fileName: 'current.csv', statementDate: '2026-10-31', completeness: 'complete' },
      previousRevision: { importedAt: 1, statement: { id: 'previous', fileName: 'previous.csv', statementDate: '2026-09-30', completeness: 'complete' }, positions: [{ ...positions[0], quantity: .5, invested: 50 }, ...positions.slice(1)] },
    })])
    const stories = buildRecapStories(changed, histories, monthly, '2026-11-07')
    expect(stories.map((story) => story.kind)).toEqual(['bridge', 'updates', 'calendar', 'winners', 'laggards'])
    expect(stories[0].insight).toMatchObject({ kind: 'bridge', gains: 32, losses: -11, net: 21, covered: 3, total: 3 })
    expect(stories[1].rows[0]).toMatchObject({ label: 'AAA', value: 'Quantity updated', detail: '0.5 → 1 units' })
  })

  it('uses Weekly session pulse and sector drivers in place of Monthly contribution and performer pages', () => {
    const positions = [position('AAA'), position('BBB'), { ...position('CCC'), sector: 'Consumer goods' }].map((holding, index) => ({ ...holding, sector: index < 2 ? 'Technology' : holding.sector }))
    const dates = ['2026-10-30', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']
    const closes = [[100, 100, 100], [100, 100, 100], [100, 100, 100], [110, 120, 90], [110, 120, 89], [111, 121, 89]]
    const histories = Object.fromEntries(positions.map((holding, index) => [quoteKey(holding), dates.map((date, day) => ({ date, close: closes[day][index] }))]))
    const stories = buildRecapStories(snapshot([folio(positions)]), histories, weekly, '2026-11-07')
    expect(stories.map((story) => story.kind)).toEqual(['session', 'map', 'weekly-sectors'])
    expect(stories[0].insight).toMatchObject({ kind: 'session', date: '2026-11-04', change: 20, covered: 3, total: 3 })
    expect(stories[2].weekly).toMatchObject({ kind: 'sectors', net: 21, sectors: [{ label: 'Technology', change: 32 }, { label: 'Consumer goods', change: -11 }] })
  })

  it('ranks period price percentages rather than money or current profit and charts actual period closes', () => {
    const positions = [position('LARGE', 100), position('FAST'), position('DOWN')]
    const histories = Object.fromEntries(positions.map((holding, index) => [quoteKey(holding), [
      { date: '2026-09-30', close: 100 }, { date: '2026-10-30', close: [105, 120, 90][index] }, { date: '2026-11-06', close: 900 },
    ]]))
    const stories = buildRecapStories(snapshot([folio(positions)]), histories, monthly, '2026-11-07')
    expect(stories.find((story) => story.kind === 'winners')).toMatchObject({ metricLabel: 'FAST', metric: '+20.00%', title: 'FAST rose the most.', rows: [{ label: 'LARGE', value: '+5.00%' }] })
    expect(stories.find((story) => story.kind === 'laggards')).toMatchObject({ metricLabel: 'DOWN', metric: '−10.00%', title: 'DOWN fell the most.' })
    expect(stories.find((story) => story.kind === 'winners')?.marketChart?.map((point) => point.close)).toEqual([100, 120])
  })

  it('keeps only public market slides under privacy and closes on FII/DII positioning with India VIX', () => {
    const session = (date: string, fiiLong: number) => ({ date, fii: { long: fiiLong, short: 100 - fiiLong }, dii: { long: 60, short: 40 } })
    const positioning: PeriodPositioning = {
      from: monthly.from, through: monthly.through, baseline: session('2026-09-30', 40), sessions: [session('2026-10-01', 38), session('2026-10-31', 30)],
      vixBaseline: { date: '2026-09-30', close: 20 }, vix: [{ date: '2026-10-01', close: 19 }, { date: '2026-10-31', close: 17 }], vixYear: { low: 10, high: 30 },
    }
    const stories = buildRecapStories(snapshot([folio([position('PRIVATE')])]), {}, monthly, '2026-11-07', true, [], { positioning })
    expect(stories.map((story) => story.kind)).toEqual(['positioning'])
    expect(JSON.stringify(stories)).not.toContain('PRIVATE')
    expect(stories[0].title).toBe('FIIs leaned short as fear eased')
    expect(buildRecapStories(snapshot([folio([position('AAA')])]), {}, monthly, '2026-11-07', false, [], { positioning }).at(-1)?.kind).toBe('positioning')
  })

})
