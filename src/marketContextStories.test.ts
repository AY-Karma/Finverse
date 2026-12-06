import { describe, expect, it } from 'vitest'
import { exposureStory, positioningStory } from './marketContextStories'
import { investmentWorkspace } from './investmentWorkspace'
import type { Position } from './types'

const holding = (id: string, type: Position['type'], value: number): Position => ({ id, ticker: id, name: id, type, quantity: 1, buyPrice: value, invested: value, lastPrice: value, currency: 'INR', exchange: type === 'mutual-fund' ? undefined : 'NSE' })

describe('market context stories', () => {
  it('splits current value by asset type and needs at least two types', () => {
    const snapshot = (positions: Position[]) => investmentWorkspace.readSnapshot({ folios: [{ id: 'folio', name: 'Folio', importedAt: 1, positions }], quotes: {} })
    const story = exposureStory(snapshot([holding('TCS', 'stock', 600), holding('FUND', 'mutual-fund', 300), holding('BEES', 'etf', 100)]), 'Portfolio')
    expect(story?.title).toBe('Stocks hold 60% of your money')
    expect(story?.rows.map((row) => [row.label, row.value])).toEqual([['Stocks', '60%'], ['Mutual funds', '30%'], ['ETFs', '10%']])
    expect(story?.metricLabel).toBe('')
    expect(exposureStory(snapshot([holding('TCS', 'stock', 600)]), 'Portfolio')).toBeUndefined()
  })

  it('keeps the positioning slide when India VIX is missing and skips it without sessions', () => {
    const session = { date: '2026-11-27', fii: { long: 20, short: 80 }, dii: { long: 60, short: 40 } }
    const story = positioningStory({ from: '2026-11-23', through: '2026-11-27', sessions: [session], baseline: { ...session, date: '2026-11-20', fii: { long: 40, short: 60 } }, vix: [] }, 'Weekly recap')
    expect(story?.title).toBe('FIIs leaned short')
    expect(story?.note).not.toContain('VIX')
    expect(positioningStory({ from: '2026-11-23', through: '2026-11-27', sessions: [], vix: [] }, 'Weekly recap')).toBeUndefined()
  })
})
