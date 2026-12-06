import { afterEach, describe, expect, it, vi } from 'vitest'
import { storyEditions } from './recapSchedule'

afterEach(() => vi.useRealTimers())

describe('story edition schedule', () => {

  it('offers the completed Monday-to-Friday week on both weekend days, then removes it Monday', () => {
    const expected = { id: 'weekly', key: 'weekly:2026-11-02', label: 'Weekly', from: '2026-11-02', through: '2026-11-06' }
    expect(storyEditions('2026-11-07').find((edition) => edition.id === 'weekly')).toEqual(expected)
    expect(storyEditions('2026-11-08').find((edition) => edition.id === 'weekly')).toEqual(expected)
    expect(storyEditions('2026-11-09').some((edition) => edition.id === 'weekly')).toBe(false)
  })

  it('keeps monthly and weekly recaps separate when the first falls on a weekend', () => {
    const editions = storyEditions('2026-11-01')
    expect(editions.map((edition) => edition.id)).toEqual(['portfolio', 'weekly', 'monthly'])
    expect(editions.find((edition) => edition.id === 'monthly')).toEqual({ id: 'monthly', key: 'monthly:2026-10', label: 'Monthly', from: '2026-10-01', through: '2026-10-31' })
    expect(editions.find((edition) => edition.id === 'weekly')).toMatchObject({ from: '2026-10-26', through: '2026-10-30' })
    expect(storyEditions('2026-11-02').some((edition) => edition.id === 'monthly')).toBe(false)
  })

  it('uses the full first day in India and switches editions at midnight IST', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-31T18:29:59Z'))
    expect(storyEditions().some((edition) => edition.id === 'monthly')).toBe(false)
    vi.setSystemTime(new Date('2026-10-31T18:30:00Z'))
    expect(storyEditions().some((edition) => edition.id === 'monthly')).toBe(true)
    vi.setSystemTime(new Date('2026-11-01T18:29:59Z'))
    expect(storyEditions().some((edition) => edition.id === 'monthly')).toBe(true)
    vi.setSystemTime(new Date('2026-11-01T18:30:00Z'))
    expect(storyEditions().some((edition) => edition.id === 'monthly')).toBe(false)
  })

})
