import { describe, expect, it, vi } from 'vitest'
import { emptyMonitorState, evaluateMonitorRules, hasDuplicateMonitorRule, holdingIdentity, ipoWatchDue, monitorRuleObservation, monitorRuleObservations, reconcileMonitorRules, sanitizeMonitorState, type MonitorAlert, type MonitorRule } from './monitor'
import type { Position } from './types'
import * as valuation from './valuation'

const position: Position = { id: 'holding', ticker: 'FMCGIETF', name: 'FMCGIETF', type: 'etf', quantity: 1, buyPrice: 40, invested: 40, lastPrice: 48, exchange: 'NSE', currency: 'INR', providerSymbol: 'FMCGIETF.NS' }

const rule: MonitorRule = {
  id: 'existing',
  holding: 'FMCGIETF',
  holdingId: 'holding',
  instrumentIdentity: holdingIdentity(position),
  condition: 'price_above',
  threshold: 47.05,
  active: true,
}

describe('IPO watch persistence', () => {
  const watch = { id: 'xflot:example', name: 'Example', openDate: '2026-11-06', closeDate: '2026-11-08', sourceUrl: 'https://www.xflot.com/ipo/example' }

  it('retains valid unique watches and rejects malformed dates, chronology and source links', () => {
    const loaded = sanitizeMonitorState({ version: 1, ipoWatches: [watch, watch,
      { ...watch, id: 'bad-date', closeDate: '2026-11-31' },
      { ...watch, id: 'backwards', openDate: '2026-11-09' },
      { ...watch, id: 'bad-url', sourceUrl: 'javascript:alert(1)' },
    ] })
    expect(loaded.ipoWatches).toEqual([watch])
    expect(sanitizeMonitorState({ version: 1, rules: [], events: [], alerts: [] })).toEqual(emptyMonitorState())
    expect(sanitizeMonitorState({ version: 1, ipoWatches: Array.from({ length: 201 }, (_, index) => ({ ...watch, id: String(index) })) }).ipoWatches).toHaveLength(200)
  })

  it('is due only on the closing calendar day in India, including the UTC date boundary', () => {
    expect(ipoWatchDue(watch, Date.parse('2026-11-07T18:29:59Z'))).toBe(false)
    expect(ipoWatchDue(watch, Date.parse('2026-11-07T18:30:00Z'))).toBe(true)
    expect(ipoWatchDue(watch, Date.parse('2026-11-08T18:29:59Z'))).toBe(true)
    expect(ipoWatchDue(watch, Date.parse('2026-11-08T18:30:00Z'))).toBe(false)
  })
})

describe('watch rule uniqueness', () => {
  it('rejects the same instrument, condition, and numeric level, including paused rules', () => {
    const candidate = { ...rule, holdingId: 'merged-holding', threshold: Number('47.050') }
    expect(hasDuplicateMonitorRule([rule], candidate)).toBe(true)
    expect(hasDuplicateMonitorRule([{ ...rule, active: false }], candidate)).toBe(true)
  })

  it('allows saving an unchanged rule but prevents editing it into another existing rule', () => {
    expect(hasDuplicateMonitorRule([rule], rule, rule.id)).toBe(false)
    expect(hasDuplicateMonitorRule([rule, { ...rule, id: 'other', threshold: 50 }], { ...rule, threshold: 50 }, rule.id)).toBe(true)
  })
})

describe('watch observations', () => {
  const now = Date.now()
  const quotes = { [valuation.quoteKey(position)]: { price: 45, at: now, source: 'yahoo' as const } }

  it('prefers the matching holding ID and otherwise the first matching identity', () => {
    const duplicate = { ...position, id: 'duplicate', name: 'Second account' }
    const rules = [{ ...rule, holdingId: duplicate.id }, { ...rule, id: 'stale', holdingId: 'old' }]
    expect(reconcileMonitorRules(rules, [position, duplicate]).map((item) => item.holdingId)).toEqual([duplicate.id, position.id])
    const conflictingId = { ...position, ticker: 'OTHER', providerSymbol: 'OTHER.NS' }
    expect(reconcileMonitorRules([rule], [conflictingId, duplicate])[0].holdingId).toBe(duplicate.id)
  })

  it('keeps conflicting quote identities unavailable in batch observations', () => {
    const otherVenue = { ...position, id: 'other', exchange: 'BSE' as const, providerSymbol: 'FMCGIETF.BO' }
    const keys = vi.spyOn(valuation, 'quoteKey').mockReturnValue('legacy-shared-key')
    try {
      const watch = { ...rule, instrumentIdentity: holdingIdentity(position) }
      const observations = monitorRuleObservations([watch], [position, otherVenue], { 'legacy-shared-key': { price: 45, at: now, source: 'yahoo' } }, now, true)
      expect(observations.get(watch.id)).toEqual({ state: 'Unavailable' })
    } finally { keys.mockRestore() }
  })

  it('shows distance only for a recent, compatible observation', () => {
    expect(monitorRuleObservation(rule, [position], quotes, now, true)).toMatchObject({ state: 'Active', matched: false, distance: (47.05 - 45) / 45 * 100 })
    expect(monitorRuleObservation(rule, [position], quotes, now, false)).toEqual({ state: 'Waiting' })
    expect(monitorRuleObservation(rule, [position], quotes, now + 2 * 86_400_000, true)).toEqual({ state: 'Waiting' })
    expect(monitorRuleObservation(rule, [position], { [valuation.quoteKey(position)]: { ...quotes[valuation.quoteKey(position)], source: 'nav' } }, now, true)).toEqual({ state: 'Waiting' })
  })

  it('expresses daily-move distance in percentage points and recognizes a negative match', () => {
    const daily = { ...rule, condition: 'daily_move' as const, threshold: 3 }
    const key = valuation.quoteKey(position)
    expect(monitorRuleObservation(daily, [position], { [key]: { ...quotes[key], changePct: -2 } }, now, true)).toMatchObject({ distance: 1, matched: false })
    expect(monitorRuleObservation(daily, [position], { [key]: { ...quotes[key], changePct: -4 } }, now, true)).toMatchObject({ matched: true })
  })
})

describe('snoozed alert persistence', () => {
  const now = Date.now()
  const alert: MonitorAlert = { id: 'alert', holdingId: position.id, holding: position.name, kind: 'price', state: 'snoozed', observationKey: 'observation', at: now, time: '', title: '', reason: '', evidence: '', metrics: [], snoozedUntil: now + 60_000 }

  it('reopens a due snooze with external data off and preserves reading preferences', () => {
    const state = { ...emptyMonitorState(), alerts: [alert], reading: { articles: [], follows: [{ id: 'banks', query: 'Banks', region: 'IN' as const }] } }
    expect(evaluateMonitorRules(state, [], {}, now, false)).toBe(state)
    const resumed = evaluateMonitorRules(state, [], {}, now + 60_000, false)
    expect(resumed.alerts[0].state).toBe('open')
    expect(resumed.alerts[0].snoozedUntil).toBeUndefined()
    expect(resumed.reading).toBe(state.reading)
  })

})

describe('unavailable watch references', () => {
  it('retains missing rules until an explicit reference resolution occurs', () => {
    const unavailable = reconcileMonitorRules([rule], [])
    expect(unavailable).toEqual([{ ...rule, unresolved: true }])
    const replacement = { ...position, id: 'replacement' }
    const resolved = reconcileMonitorRules(unavailable, [replacement])
    expect(resolved).toEqual(unavailable)
  })

  it('never evaluates a rule still marked unresolved even when its holding ID exists', () => {
    const state = { ...emptyMonitorState(), rules: [{ ...rule, unresolved: true }] }
    const now = Date.now()
    expect(evaluateMonitorRules(state, [position], { [valuation.quoteKey(position)]: { price: 100, at: now, source: 'yahoo' } }, now, true)).toBe(state)
  })

})

describe('watch rules for securities the user does not own', () => {
  const security = { kind: 'equity', symbol: 'TCS.NS', isin: 'INE467B01029', name: 'Tata Consultancy Services', type: 'stock' } as const
  const fundSecurity = { kind: 'fund', code: 119551, name: 'Example Nifty 50 Index Fund Direct Growth' } as const
  const watch = (overrides: Partial<MonitorRule> = {}): MonitorRule => ({
    id: 'watched', holding: security.name, holdingId: 'watch:equity:TCS.NS:INE467B01029', instrumentIdentity: 'watch:equity:TCS.NS:INE467B01029',
    condition: 'price_above', threshold: 4000, active: true, security, ...overrides,
  })
  const now = Date.now()
  const quotes = { 'watch:equity:TCS.NS:INE467B01029': { price: 4100, at: now - 60_000, source: 'yahoo' as const, changePct: 1.2 } }

  it('is observed from its own quote without any holding', () => {
    expect(monitorRuleObservation(watch(), [], quotes, now, true)).toMatchObject({ state: 'Active', matched: true })
    expect(monitorRuleObservation(watch({ threshold: 5000 }), [], quotes, now, true)).toMatchObject({ state: 'Active', matched: false })
    expect(monitorRuleObservation(watch(), [], {}, now, true).state).toBe('Waiting')
    expect(monitorRuleObservation(watch({ active: false }), [], quotes, now, true).state).toBe('Paused')
  })

  it('follows funds by published NAV only', () => {
    const fundRule = watch({ id: 'fund', security: fundSecurity, holdingId: 'watch:fund:119551', instrumentIdentity: 'watch:fund:119551', threshold: 100 })
    const nav = { 'watch:fund:119551': { price: 120, at: now - 3_600_000, source: 'nav' as const, changePct: 0.4 } }
    expect(monitorRuleObservation(fundRule, [], nav, now, true)).toMatchObject({ state: 'Active', matched: true })
    expect(monitorRuleObservation(fundRule, [], { 'watch:fund:119551': { ...nav['watch:fund:119551'], source: 'yahoo' } }, now, true).state).toBe('Waiting')
    expect(monitorRuleObservation(watch(), [], { 'watch:equity:TCS.NS:INE467B01029': { ...quotes['watch:equity:TCS.NS:INE467B01029'], source: 'nav' as const } }, now, true).state).toBe('Waiting')
  })

  it('creates one alert per provider day and names the watched security', () => {
    const state = { ...emptyMonitorState(), rules: [watch()] }
    const first = evaluateMonitorRules(state, [], quotes, now, true)
    expect(first.alerts).toHaveLength(1)
    expect(first.alerts[0]).toMatchObject({ holding: security.name, holdingId: 'watch:equity:TCS.NS:INE467B01029', title: 'Price is above your level' })
    expect(first.alerts[0].evidence).toContain('₹4,100.00')
    expect(evaluateMonitorRules(first, [], quotes, now, true).alerts).toHaveLength(1)
    expect(evaluateMonitorRules(state, [], quotes, now, false).alerts).toHaveLength(0)
  })

  it('survives holding reconciliation and storage, and drops rules whose security is invalid', () => {
    expect(reconcileMonitorRules([watch()], [])).toEqual([watch()])
    const stored = sanitizeMonitorState({ version: 1, rules: [watch(), watch({ id: 'bad', security: { ...security, isin: 'nope' } }), watch({ id: 'forged', holdingId: 'x', instrumentIdentity: 'y' })] })
    expect(stored.rules.map((item) => item.id)).toEqual(['watched', 'forged'])
    expect(stored.rules[1]).toMatchObject({ holdingId: 'watch:equity:TCS.NS:INE467B01029', instrumentIdentity: 'watch:equity:TCS.NS:INE467B01029' })
    expect(hasDuplicateMonitorRule([watch()], { instrumentIdentity: watch().instrumentIdentity, condition: 'price_above', threshold: 4000 })).toBe(true)
  })

})
