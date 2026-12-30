import { describe, expect, it } from 'vitest'
import { lastNavRefreshAt, latestDueNavDate, nextNavRefreshAt } from './navRefreshSchedule'

describe('NAV check times', () => {
  it.each([
    ['2026-11-08T21:30:00Z', '2026-11-08T21:41:00Z'], // 03:00 -> 03:11 IST
    ['2026-11-08T21:41:00Z', '2026-11-08T23:37:00Z'], // 03:11 -> 05:07 IST
    ['2026-11-09T08:37:00Z', '2026-11-09T12:37:00Z'], // 14:07 -> 18:07 IST
    ['2026-11-09T15:37:00Z', '2026-11-09T17:47:00Z'], // 21:07 -> 23:17 IST
    ['2026-11-09T17:47:00Z', '2026-11-09T21:41:00Z'], // 23:17 -> next day's 03:11 IST
  ])('schedules the next provider run plus settling time after %s', (from, expected) => {
    expect(new Date(nextNavRefreshAt(Date.parse(from))).toISOString()).toBe(new Date(expected).toISOString())
  })

  it('waits for the settling window rather than checking at ingestion start', () => {
    const ingestedAt = Date.parse('2026-11-09T12:35:00Z')
    expect(nextNavRefreshAt(ingestedAt)).toBe(ingestedAt + 120_000)
    expect(nextNavRefreshAt(ingestedAt + 119_999)).toBe(ingestedAt + 120_000)
    expect(nextNavRefreshAt(ingestedAt + 120_000)).toBe(Date.parse('2026-11-09T15:37:00Z'))
  })

  it('handles IST day and year boundaries independently of the host timezone', () => {
    expect(nextNavRefreshAt(Date.parse('2026-12-31T18:29:59Z'))).toBe(Date.parse('2026-12-31T21:41:00Z'))
    expect(nextNavRefreshAt(Date.parse('2026-12-31T18:30:00Z'))).toBe(Date.parse('2026-12-31T21:41:00Z'))
  })

  it.each([
    ['2026-11-09T17:46:59Z', '2026-11-09T15:37:00Z'],
    ['2026-11-09T17:47:00Z', '2026-11-09T17:47:00Z'],
    ['2026-11-09T19:00:00Z', '2026-11-09T17:47:00Z'], // 00:30 IST looks back to last night.
  ])('finds the check time at or before %s', (from, expected) => {
    expect(lastNavRefreshAt(Date.parse(from))).toBe(Date.parse(expected))
  })

  it.each([
    ['before tonight\'s check', '2026-12-30T23:16:59+05:30', '2026-12-29'],
    ['from tonight\'s check', '2026-12-30T23:17:00+05:30', '2026-12-30'],
    ['after midnight', '2026-12-31T00:30:00+05:30', '2026-12-30'],
    ['on a Sunday', '2026-12-20T23:30:00+05:30', '2026-12-18'],
    ['on Monday morning', '2026-12-21T09:00:00+05:30', '2026-12-18'],
    ['on a holiday next to a weekend', '2026-12-27T12:00:00+05:30', '2026-12-24'],
  ])('expects no NAV newer than the last business day %s', (_label, at, expected) => {
    expect(latestDueNavDate(Date.parse(at))).toBe(expected)
  })

  it('rejects an invalid clock value', () => {
    expect(() => nextNavRefreshAt(NaN)).toThrow('NAV refresh time must be a finite timestamp.')
  })
})
