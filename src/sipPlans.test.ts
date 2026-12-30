import { describe, expect, it } from 'vitest'
import { sipUnits, usesEquityCalendar, dueSipDates, editSipPlan, freezeDueSipInstalments, pendingSipDate, settleSipPlan, normalizeSipAmountInput, parseSipAmount, parseSipPlan, sipDateOnOrAfter, sipSchedule, type SipPlan } from './sipPlans'

const plan: SipPlan = { id: 'p1', schemeCode: 122639, schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth', amount: 5000, day: 5, start: '2026-12-05', provider: 'groww', method: 'Provider AutoPay', paused: false }

describe('SIP amount bounds', () => {
  it('accepts eight whole-number digits and up to two decimals, including formatted pastes', () => {
    expect(parseSipAmount('9,99,99,999.99')).toBe(99_999_999.99)
    expect(parseSipAmount('1')).toBe(1)
    expect(normalizeSipAmountInput(' 5,000.50 ')).toBe('5000.50')
    expect(normalizeSipAmountInput('5000.')).toBe('5000.')
  })

  it.each(['100000000', '9,99,99,999.999', '0.99'])('rejects %s', (value) => {
    expect(parseSipAmount(value)).toBeNull()
  })
})

describe('SIP schedule', () => {
  it('starts at the first instalment and then follows today, clamping short months', () => {
    expect(sipDateOnOrAfter(plan, '2026-11-22')).toBe('2026-12-05')
    expect(sipDateOnOrAfter(plan, '2027-01-05')).toBe('2027-01-05')
    expect(sipDateOnOrAfter(plan, '2027-01-06')).toBe('2027-02-05')
    expect(sipDateOnOrAfter({ start: '2027-01-31', day: 31 }, '2027-02-01')).toBe('2027-02-28')
    expect(sipDateOnOrAfter({ start: '2028-01-31', day: 31 }, '2028-02-01')).toBe('2028-02-29')
    expect(sipDateOnOrAfter({ start: '2026-12-31', day: 31 }, '2026-12-31')).toBe('2026-12-31')
  })

  it('skips only the chosen instalment and forgets the skip once it passes', () => {
    const skipped = { ...plan, skipDate: '2026-12-05' }
    expect(sipSchedule(skipped, '2026-11-22')).toEqual({ next: '2027-01-05', skipped: '2026-12-05' })
    expect(sipSchedule(skipped, '2026-12-06')).toEqual({ next: '2027-01-05' })
    expect(sipSchedule(plan, '2026-11-22')).toEqual({ next: '2026-12-05' })
  })

})

describe('saved SIP plans', () => {
  it('keeps valid plans and rejects tampered fields', () => {
    expect(parseSipPlan(plan)).toEqual(plan)
    expect(parseSipPlan({ ...plan, skipDate: '2026-12-05' })?.skipDate).toBe('2026-12-05')
    for (const value of [null, { ...plan, amount: 0 }, { ...plan, amount: 1.234 }, { ...plan, day: 32 }, { ...plan, start: '2026-02-31' }, { ...plan, provider: 'bank' },
      { ...plan, method: 'Cash' }, { ...plan, schemeCode: -1 }, { ...plan, schemeName: '' }, { ...plan, paused: 'no' }, { ...plan, skipDate: 'soon' }]) expect(parseSipPlan(value)).toBeNull()
  })
})

describe('SIP instalment registration', () => {
  const live = { ...plan, start: '2026-10-05' }
  const navs = [{ date: '2026-10-05', close: 80 }, { date: '2026-11-06', close: 100 }, { date: '2026-12-07', close: 125 }]

  it('records each due instalment against the first NAV published on or after its date', () => {
    expect(dueSipDates(live, '2026-11-22')).toEqual(['2026-10-05', '2026-11-05'])
    const settled = settleSipPlan(live, '2026-11-22', navs)
    expect(settled.instalments).toEqual([
      { date: '2026-10-05', status: 'recorded', amount: 5000, navDate: '2026-10-05', nav: 80, units: 62.497 },
      { date: '2026-11-05', status: 'recorded', amount: 5000, navDate: '2026-11-06', nav: 100, units: 49.998 },
    ])
    expect(settled.start).toBe('2026-12-05')
    expect(settleSipPlan(settled, '2026-11-22', navs)).toBe(settled)
  })

  it('waits for an unpublished NAV, never uses a NAV dated after today, and keeps the order', () => {
    const due = { ...plan, start: '2026-12-05' }
    expect(settleSipPlan(due, '2026-12-05', navs)).toBe(due)
    expect(pendingSipDate(due, '2026-12-05')).toBe('2026-12-05')
    expect(settleSipPlan(due, '2026-12-07', navs).instalments).toEqual([{ date: '2026-12-05', status: 'recorded', amount: 5000, navDate: '2026-12-07', nav: 125, units: 39.998 }])
    expect(settleSipPlan(live, '2026-11-22', [{ date: '2026-11-06', close: 100 }]).instalments![0]).toMatchObject({ date: '2026-10-05', navDate: '2026-11-06' })
  })

  it('settles a skipped instalment without units and leaves paused plans alone', () => {
    const skipped = settleSipPlan({ ...live, skipDate: '2026-11-05' }, '2026-11-22', navs)
    expect(skipped.instalments!.map((item) => item.status)).toEqual(['recorded', 'skipped'])
    expect(skipped.skipDate).toBeUndefined()
    const paused = { ...live, paused: true }
    expect(settleSipPlan(paused, '2026-11-22', navs)).toBe(paused)
    expect(pendingSipDate(paused, '2026-11-22')).toBeUndefined()
  })

  it('keeps recorded history through storage and rejects altered entries', () => {
    const settled = settleSipPlan(live, '2026-11-22', navs)
    expect(parseSipPlan(JSON.parse(JSON.stringify(settled)))).toEqual(settled)
    expect(parseSipPlan({ ...settled, instalments: [{ date: '2026-10-05', status: 'recorded', amount: 5000, navDate: '2026-10-04', nav: 80, units: 62.5 }] })).toBeNull()
    expect(parseSipPlan({ ...settled, instalments: [{ date: '2026-10-05', status: 'recorded', amount: 5000, navDate: '2026-10-05', nav: -1, units: 62.5 }] })).toBeNull()
  })

  it('freezes due waiting instalments before edits and settles them before the live schedule', () => {
    const waiting = { ...live, amount: 7000, start: '2026-10-05' }
    const frozen = freezeDueSipInstalments(waiting, '2026-11-22')
    expect(frozen).toMatchObject({ start: '2026-12-05', pending: [
      { date: '2026-10-05', amount: 7000, skipped: false }, { date: '2026-11-05', amount: 7000, skipped: false },
    ] })
    expect(pendingSipDate({ ...frozen, paused: true }, '2026-11-22')).toBe('2026-10-05')
    const paused = settleSipPlan({ ...frozen, amount: 9000, day: 10, paused: true }, '2026-11-22', navs)
    expect(paused.instalments?.map((item) => item.status === 'recorded' && [item.date, item.amount])).toEqual([
      ['2026-10-05', 7000], ['2026-11-05', 7000],
    ])
    expect(paused.start).toBe('2026-12-05')
    expect(sipDateOnOrAfter(paused, '2026-11-22')).toBe('2026-12-10')
  })

  it('preserves skipped due dates across a later skip, while allowing today to be skipped', () => {
    const earlierSkipped = { ...live, skipDate: '2026-10-05' }
    const frozen = freezeDueSipInstalments(earlierSkipped, '2026-11-22')
    expect(frozen.pending).toEqual([{ date: '2026-10-05', amount: 5000, skipped: true }, { date: '2026-11-05', amount: 5000, skipped: false }])
    expect(frozen.skipDate).toBeUndefined()
    const today = { ...plan, start: '2026-11-05', day: 5 }
    expect(freezeDueSipInstalments(today, '2026-11-05', '2026-11-05')).toBe(today)
  })

  it('does not record dates that passed during a pause when tracking resumes', () => {
    const beforeDue = { ...plan, start: '2026-12-05', day: 5 }
    const paused = { ...freezeDueSipInstalments(beforeDue, '2026-12-04'), paused: true }
    const elapsed = freezeDueSipInstalments(paused, '2027-01-06')
    expect(elapsed).toBe(paused)
    const resumed = { ...elapsed, paused: false, start: sipDateOnOrAfter(elapsed, '2027-01-06') }
    expect(resumed.start).toBe('2027-02-05')
    expect(settleSipPlan(resumed, '2027-01-06', [{ date: '2027-01-05', close: 100 }]).instalments).toBeUndefined()
  })

  it('lets an edit move the schedule earlier, or later in the same month, around a waiting instalment', () => {
    expect(editSipPlan({ ...plan, start: '2027-01-20', day: 20 }, { ...plan, start: '2027-01-05', day: 5 }, '2026-12-30').start).toBe('2027-01-05')
    const moved = editSipPlan(plan, { ...plan, start: '2026-12-20', day: 20, amount: 9000 }, '2026-12-10')
    expect(moved).toMatchObject({ start: '2026-12-20', amount: 9000, pending: [{ date: '2026-12-05', amount: 5000, skipped: false }] })
    const settled: SipPlan = { ...plan, start: '2027-01-05', instalments: [{ date: '2026-12-05', status: 'skipped' }] }
    expect(editSipPlan(settled, { ...settled, start: '2026-12-05' }, '2026-12-05').start).toBe('2027-01-05')
  })

  it('skips and restores an instalment on its due day', () => {
    const skipped = editSipPlan(plan, { ...plan, skipDate: '2026-12-05' }, '2026-12-05')
    expect(skipped).toMatchObject({ start: '2026-12-05', skipDate: '2026-12-05' })
    const restored = editSipPlan(skipped, { ...skipped, skipDate: undefined }, '2026-12-05')
    expect(restored.pending).toBeUndefined()
    expect(settleSipPlan(restored, '2026-12-05', [{ date: '2026-12-07', close: 100 }, { date: '2026-12-05', close: 100 }], false).instalments?.[0]).toMatchObject({ status: 'recorded' })
  })

  it('validates frozen fields and accepts old saved plans without them', () => {
    expect(parseSipPlan(plan)?.pending).toBeUndefined()
    expect(parseSipPlan({ ...plan, pending: [{ date: '2026-12-05', amount: 5000, skipped: false }] })?.pending).toEqual([{ date: '2026-12-05', amount: 5000, skipped: false }])
    expect(parseSipPlan({ ...plan, pending: [{ date: '2026-02-31', amount: 5000, skipped: false }] })).toBeNull()
  })
})

describe('SIP allotment precision', () => {
  it('deducts 0.005% stamp duty and rounds units to three decimals', () => {
    expect(sipUnits(5000, 88.762)).toBe(56.328)
    expect(sipUnits(1_00_000, 100)).toBe(999.95)
  })

  it('uses the expected business-day NAV for equity schemes, skipping weekends and listed holidays', () => {
    const holiday = { ...plan, start: '2026-11-24', day: 24 }
    const navs = [{ date: '2026-11-24', close: 90 }, { date: '2026-11-25', close: 91 }]
    // 24 Nov 2026 is a listed holiday, so the 25 Nov NAV applies even if a provider publishes a 24 Nov figure.
    expect(settleSipPlan(holiday, '2026-11-25', navs).instalments![0]).toMatchObject({ navDate: '2026-11-25', nav: 91 })
    expect(settleSipPlan(holiday, '2026-11-24', navs)).toBe(holiday)
    expect(settleSipPlan(holiday, '2026-11-25', navs, false).instalments![0]).toMatchObject({ navDate: '2026-11-24', nav: 90 })
    expect(usesEquityCalendar('ICICI Prudential Liquid Fund Direct Growth')).toBe(false)
    expect(usesEquityCalendar('Example Fund', 'Overnight')).toBe(false)
    expect(usesEquityCalendar('Parag Parikh Flexi Cap Fund')).toBe(true)
  })

  it('projects and settles the 2027 Republic Day SIP on the next business day', () => {
    const republicDay = { ...plan, start: '2027-01-26', day: 26 }
    const settled = settleSipPlan(republicDay, '2027-01-27', [{ date: '2027-01-27', close: 100 }])
    expect(settled.instalments?.[0]).toMatchObject({ date: '2027-01-26', navDate: '2027-01-27' })
    expect(settleSipPlan({ ...plan, start: '2026-12-31', day: 31 }, '2026-12-31', [{ date: '2026-12-31', close: 100 }]).instalments?.[0]).toMatchObject({ date: '2026-12-31', navDate: '2026-12-31' })
  })
})
