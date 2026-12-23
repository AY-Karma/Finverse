import { describe, expect, it } from 'vitest'
import { EMPTY_FOLLOWS, parseMonitorFollows, toggleFollowedDay } from './monitorFollows'
import { sanitizeMonitorState } from './monitor'

describe('notification follows', () => {
  it('toggles calendar days and drops days that have passed', () => {
    const days = toggleFollowedDay({ ...EMPTY_FOLLOWS, days: ['2026-11-01'] }, '2026-11-25', '2026-11-22')
    expect(days.days).toEqual(['2026-11-25'])
    expect(toggleFollowedDay(days, '2026-11-25', '2026-11-22').days).toEqual([])
  })

  it('keeps valid saved follows and rejects malformed ones', () => {
    const follows = { days: ['2026-11-25'], dismissed: ['economy:1'] }
    expect(parseMonitorFollows(follows)).toEqual(follows)
    for (const value of [null, [], { ...follows, days: ['2026-02-31'] }, { ...follows, dismissed: [5] }]) expect(parseMonitorFollows(value)).toBeNull()
    expect(sanitizeMonitorState({ version: 1, rules: [], events: [], alerts: [], follows }).follows).toEqual(follows)
    // Company follows saved before company updates were removed are dropped without losing followed days.
    expect(parseMonitorFollows({ ...follows, companies: [{ identity: 'NSE:KRN', name: 'KRN', since: 1000 }] })).toEqual(follows)
    expect(sanitizeMonitorState({ version: 1, rules: [], events: [], alerts: [], follows: { bad: true } }).follows).toBeUndefined()
  })
})
