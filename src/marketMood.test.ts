import { describe, expect, it } from 'vitest'
import {
  breadthComponent, combineMood, fiiComponent, momentumComponent, moodBand, percentileRank, safeHavenComponent, volatilityComponent, type ClosePoint,
} from './marketMood'

const day = (index: number) => new Date(Date.UTC(2025, 0, 1) + index * 86_400_000).toISOString().slice(0, 10)
const series = (values: number[]): ClosePoint[] => values.map((close, index) => ({ date: day(index), close }))

describe('market mood scoring', () => {
  it('uses the published fear-to-greed bands', () => {
    expect([0, 24, 25, 44, 45, 55, 56, 75, 76, 100].map(moodBand)).toEqual([
      'extreme-fear', 'extreme-fear', 'fear', 'fear', 'neutral', 'neutral', 'greed', 'greed', 'extreme-greed', 'extreme-greed',
    ])
    expect(percentileRank([1, 2, 3, 4], 3)).toBe(75)
  })

  it('reads a volatility spike as fear and calm as greed', () => {
    const calm = Array.from({ length: 300 }, (_, index) => 12 + (index % 5))
    expect(volatilityComponent(series([...calm, 30])).score).toBe(0)
    expect(volatilityComponent(series([...calm, 10])).score).toBeGreaterThan(95)
    expect(volatilityComponent(series([...calm, 30])).reading).toContain('India VIX 30.00')
  })

  it('ranks NIFTY 50 against its 125-session average', () => {
    const rally = Array.from({ length: 400 }, (_, index) => 100 + (index % 7) + (index >= 380 ? (index - 379) * 2 : 0))
    const component = momentumComponent(series(rally))
    expect(component.score).toBeGreaterThan(95)
    expect(component.reading).toMatch(/above its 125-session average/)
    expect(momentumComponent(series(rally.slice(0, 100))).score).toBeNull()
  })

  it('treats gold outperforming equities as fear', () => {
    const nifty = series(Array.from({ length: 300 }, (_, index) => 100 + index * 0.1))
    const gold = series(Array.from({ length: 300 }, (_, index) => 100 + (index > 280 ? (index - 280) * 3 : 0)))
    const component = safeHavenComponent(nifty, gold)
    expect(component.score).toBeLessThan(10)
    expect(component.reading).toContain('trailed gold')
  })

  it('scores breadth and FII positioning as shares where half is neutral', () => {
    expect(breadthComponent([{ date: '2026-11-26', advances: 600, declines: 400 }, { date: '2026-11-27', advances: 400, declines: 600 }]).score).toBe(50)
    expect(fiiComponent({ date: '2026-11-27', long: 22, short: 78 }).score).toBe(22)
    expect(breadthComponent([]).score).toBeNull()
    expect(fiiComponent(null).reading).toContain('unavailable')
  })

  it('averages only the inputs that were read and reports the latest session', () => {
    const mood = combineMood([
      fiiComponent({ date: '2026-11-26', long: 20, short: 80 }),
      breadthComponent([{ date: '2026-11-27', advances: 80, declines: 20 }]),
      fiiComponent(null),
    ], series([15, 16]), '2026-11-28T00:00:00Z')
    expect(mood.score).toBe(50)
    expect(mood.band).toBe('neutral')
    expect(mood.asOf).toBe('2026-11-27')
    expect(mood.vix).toEqual({ value: 16, change: 1, asOf: day(1) })
    expect(combineMood([fiiComponent(null)], [], '').score).toBeNull()
  })
})
