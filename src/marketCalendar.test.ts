import { describe, expect, it } from 'vitest'
import { getMarketCalendarInfo, isRegularMarketOpen, isSpecialMarketOpen } from './marketCalendar'

describe('NSE regular-session calendar', () => {
  it.each([
    ['2026-11-08T08:49:59Z', false],
    ['2026-11-08T08:50:00Z', true],
    ['2026-11-08T09:59:59Z', true],
    ['2026-11-08T10:00:00Z', false],
  ])('polls during the announced Muhurat session at %s without inventing regular sessions', (now, open) => {
    const date = new Date(now)
    expect(isSpecialMarketOpen(date)).toBe(open)
    expect(isRegularMarketOpen(date)).toBe(false)
  })

  it.each([
    ['2026-09-23T03:44:59Z', false, '2026-09-22T10:00:00.000Z', '2026-09-23T03:45:00.000Z'],
    ['2026-09-23T03:45:00Z', true, '2026-09-22T10:00:00.000Z', '2026-09-24T03:45:00.000Z'],
    ['2026-09-23T09:59:59Z', true, '2026-09-22T10:00:00.000Z', '2026-09-24T03:45:00.000Z'],
    ['2026-09-23T10:00:00Z', false, '2026-09-23T10:00:00.000Z', '2026-09-24T03:45:00.000Z'],
  ])('uses the correct completed session at %s', (now, open, lastClose, nextOpen) => {
    const date = new Date(now)
    const calendar = getMarketCalendarInfo(date)
    expect(isRegularMarketOpen(date)).toBe(open)
    expect(calendar.lastSessionClose?.toISOString()).toBe(lastClose)
    expect(calendar.nextSessionOpen?.toISOString()).toBe(nextOpen)
  })

  it('does not invent sessions in unverified years, while preserving the polling fallback', () => {
    const future = new Date('2028-01-04T04:00:00Z')
    expect(getMarketCalendarInfo(future)).toMatchObject({
      year: 2028, available: false, lastSessionClose: null, nextSessionOpen: null, holidays: [],
    })
    expect(isRegularMarketOpen(future)).toBe(true)
    expect(getMarketCalendarInfo(new Date('2027-12-31T10:00:00Z')).nextSessionOpen).toBeNull()
    expect(getMarketCalendarInfo(new Date('2026-01-01T03:00:00Z')).lastSessionClose).toBeNull()
  })

  it('carries sessions and holidays from 2026 into 2027', () => {
    const lastDay = getMarketCalendarInfo(new Date('2026-12-31T10:00:00Z'))
    expect(lastDay.nextSessionOpen?.toISOString()).toBe('2027-01-01T03:45:00.000Z')
    expect(lastDay.holidays[0]).toEqual({ date: '2027-01-26', name: 'Republic Day', daysAway: 26 })
    expect(getMarketCalendarInfo(new Date('2027-01-01T03:00:00Z')).lastSessionClose?.toISOString()).toBe('2026-12-31T10:00:00.000Z')
    // Two holidays in a row: Ambedkar Jayanti, then Ram Navami.
    expect(isRegularMarketOpen(new Date('2027-04-14T06:00:00Z'))).toBe(false)
    expect(getMarketCalendarInfo(new Date('2027-04-14T06:00:00Z')).nextSessionOpen?.toISOString()).toBe('2027-04-16T03:45:00.000Z')
    const days = getMarketCalendarInfo(new Date('2027-01-01T06:00:00Z')).holidays
    expect(days).toHaveLength(10)
    expect(days.every(({ date }) => ![0, 6].includes(new Date(date).getUTCDay()))).toBe(true)
  })

})
