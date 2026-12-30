import { describe, expect, it } from 'vitest'
import { investmentWorkspace } from './investmentWorkspace'
import { answerSipImport, applySipEstimates, reconcileSipImports, sipEntriesForFund, sipImportQuestions } from './sipHoldings'
import type { SipPlan } from './sipPlans'
import type { Folio, Position } from './types'

const name = 'Parag Parikh Flexi Cap Fund Direct Growth'
const fund: Position = { id: 'pp', ticker: 'PPFAS', name, type: 'mutual-fund', quantity: 120, buyPrice: 70, invested: 8400, lastPrice: 90, currency: 'INR', mfScheme: { code: 122639, name, source: 'confirmed' } }
const folio = (statementDate: string | null, quantity = 120, previous?: { statementDate: string; quantity: number }, options: { id?: string; importId?: string; previousId?: string; importedAt?: string } = {}): Folio => ({
  id: options.id ?? 'f1', name: `Folio ${options.id ?? 'f1'}`, importedAt: Date.parse(`${options.importedAt ?? statementDate ?? '2026-11-10'}T10:00:00Z`), positions: [{ ...fund, quantity }],
  statement: { id: options.importId ?? `s-${statementDate}`, fileName: 'cas.pdf', statementDate, completeness: 'complete' },
  ...(previous ? { previousRevision: { statement: { id: options.previousId ?? `prev-${options.id ?? 'f1'}`, fileName: 'cas.pdf', statementDate: previous.statementDate, completeness: 'complete' as const }, importedAt: Date.parse(`${previous.statementDate}T10:00:00Z`), positions: [{ ...fund, quantity: previous.quantity }] } } : {}),
})
const recorded = (date: string, units = 50, added = true) => ({ date, status: 'recorded' as const, amount: 5000, navDate: date, nav: 100, units, ...(added ? { added: true as const } : {}) })
const plan: SipPlan = { id: 'sip', schemeCode: 122639, schemeName: name, amount: 5000, day: 5, start: '2026-12-05', provider: 'groww', method: 'Provider AutoPay', paused: false,
  instalments: [recorded('2026-10-05', 56.328), recorded('2026-11-05', 53.932), { date: '2026-12-05', status: 'skipped' }] }

describe('SIP estimates in holdings', () => {
  it('keeps added estimates until an account unit rise claims them', () => {
    const holdings = applySipEstimates(investmentWorkspace.prepareHoldings([folio('2026-10-31')]), [plan])
    expect(holdings.positions[0]).toMatchObject({ quantity: 230.26, invested: 18_400, sipEstimate: { units: 110.26, amount: 10_000, instalments: 2 } })
    expect(holdings.rawPositions[0].quantity).toBe(120)
  })

  it('keeps unresolved estimates for imports on the NAV day and the next day, including a missing statement date', () => {
    for (const [statementDate, importedAt] of [['2026-11-05', '2026-11-05'], ['2026-11-06', '2026-11-06'], [null, '2026-11-06']] as const) {
      const current = folio(statementDate, 120, { statementDate: '2026-11-04', quantity: 120 }, { importId: `new-${importedAt}`, importedAt })
      const one: SipPlan = { ...plan, instalments: [recorded('2026-11-05', 50)] }
      expect(sipImportQuestions([one], [current])).toHaveLength(1)
      expect(sipEntriesForFund([one], [current], 122639)[0].state).toBe('review')
      expect(applySipEstimates(investmentWorkspace.prepareHoldings([current]), [one]).positions[0].quantity).toBe(170)
    }
  })

  it('uses only the same account revision and asks when two accounts or a new account could explain an instalment', () => {
    const one: SipPlan = { ...plan, instalments: [recorded('2026-11-05', 50)] }
    const growing = folio('2026-11-10', 170, { statementDate: '2026-10-31', quantity: 120 }, { id: 'a', importId: 'a-new' })
    const unrelated = folio('2026-11-20', 200, { statementDate: '2026-11-01', quantity: 200 }, { id: 'b', importId: 'b-new' })
    const [sameAccount] = reconcileSipImports([one], [growing, unrelated])
    expect(sameAccount.instalments?.[0]).toMatchObject({ imported: { accountId: 'a', importId: 'a-new', units: 50 } })
    const both = folio('2026-11-10', 170, { statementDate: '2026-10-31', quantity: 120 }, { id: 'b', importId: 'b-rise' })
    expect(reconcileSipImports([one], [growing, both])[0].instalments?.[0]).not.toHaveProperty('imported')
    expect(sipImportQuestions([one], [growing, both])).toHaveLength(2)
    const newAccount = folio('2026-11-10', 170, undefined, { id: 'new', importId: 'new-account' })
    expect(reconcileSipImports([one], [newAccount])[0].instalments?.[0]).not.toHaveProperty('imported')
    expect(sipImportQuestions([one], [newAccount])).toHaveLength(1)
  })

  it('claims oldest first while the rise covers two instalments, one instalment, or neither', () => {
    const two: SipPlan = { ...plan, instalments: [recorded('2026-10-05', 50), recorded('2026-11-05', 40, false)] }
    const accounts = (units: number) => [folio('2026-11-30', 100 + units, { statementDate: '2026-09-30', quantity: 100 })]
    expect(reconcileSipImports([two], accounts(90))[0].instalments?.map((item) => item.status === 'recorded' && !!item.imported)).toEqual([true, true])
    const one = reconcileSipImports([two], accounts(50))[0]
    expect(one.instalments?.map((item) => item.status === 'recorded' && !!item.imported)).toEqual([true, false])
    expect(sipImportQuestions([one], accounts(50)).map((question) => question.date)).toEqual(['2026-11-05'])
    expect(reconcileSipImports([two], accounts(0))[0].instalments?.every((item) => item.status === 'recorded' && !item.imported)).toBe(true)
  })

  it('never uses one rise twice when reconciliation runs again', () => {
    const two: SipPlan = { ...plan, instalments: [recorded('2026-10-05', 50), recorded('2026-11-05', 50)] }
    const accounts = [folio('2026-11-30', 150, { statementDate: '2026-09-30', quantity: 100 })]
    const first = reconcileSipImports([two], accounts)
    expect(reconcileSipImports(first, accounts)).toBe(first)
    expect(applySipEstimates(investmentWorkspace.prepareHoldings(accounts), first).positions[0].quantity).toBe(200)
  })

  it('claims or asks again on the next import when an earlier question went unanswered', () => {
    const one: SipPlan = { ...plan, instalments: [recorded('2026-11-05', 50)] }
    const arrived = folio('2026-11-12', 170, { statementDate: '2026-11-05', quantity: 120 })
    const [claimed] = reconcileSipImports([one], [arrived])
    expect(claimed.instalments?.[0]).toMatchObject({ imported: { units: 50 } })
    expect(applySipEstimates(investmentWorkspace.prepareHoldings([arrived]), [claimed]).positions[0].quantity).toBe(170)
    expect(sipImportQuestions([one], [folio('2026-11-12', 120, { statementDate: '2026-11-05', quantity: 120 })])).toHaveLength(1)
  })

  it('claims an answered-Not-yet instalment once a newer import brings its units', () => {
    const notYet = answerSipImport({ ...plan, instalments: [recorded('2026-11-05', 50)] }, '2026-11-05', { accountId: 'f1', importId: 'first', statementDate: '2026-11-05' }, false)
    const [claimed] = reconcileSipImports([notYet], [folio('2026-11-12', 170, { statementDate: '2026-11-05', quantity: 120 }, { previousId: 'first' })])
    expect(claimed.instalments?.[0]).toMatchObject({ imported: { accountId: 'f1', units: 50 } })
    expect(claimed.instalments?.[0]).not.toHaveProperty('review')
  })

  it('keeps a claim after its account sells the fund while another account still holds it', () => {
    const [claimed] = reconcileSipImports([{ ...plan, instalments: [recorded('2026-11-05', 50)] }], [folio('2026-11-10', 170, { statementDate: '2026-10-31', quantity: 120 }, { importId: 'claim' })])
    const sold = { ...folio('2026-11-20', 0, { statementDate: '2026-11-10', quantity: 170 }, { previousId: 'claim' }), positions: [] }
    const other = folio('2026-11-01', 30, undefined, { id: 'other' })
    const [kept] = reconcileSipImports([claimed], [sold, other])
    expect(applySipEstimates(investmentWorkspace.prepareHoldings([sold, other]), [kept]).positions[0].quantity).toBe(30)
  })

  it('lists only instalments the latest import brought in', () => {
    const one: SipPlan = { ...plan, instalments: [recorded('2026-11-05', 50)] }
    const first = folio('2026-11-10', 170, { statementDate: '2026-10-31', quantity: 120 }, { importId: 'claim' })
    const [claimed] = reconcileSipImports([one], [first])
    expect(sipEntriesForFund([claimed], [first], 122639).map((entry) => entry.state)).toEqual(['matched'])
    const later = folio('2026-11-20', 170, { statementDate: '2026-11-10', quantity: 170 }, { previousId: 'claim' })
    expect(sipEntriesForFund(reconcileSipImports([claimed], [later]), [later], 122639)).toEqual([])
  })

  it('keeps matched units only when exactly one instalment explains the rise, even with an extra purchase', () => {
    const one: SipPlan = { ...plan, instalments: [recorded('2026-11-05', 50)] }
    const [matched] = reconcileSipImports([one], [folio('2026-11-10', 150.5, { statementDate: '2026-10-31', quantity: 100 })])
    expect(matched.instalments?.[0]).toMatchObject({ imported: { units: 50.5 } })
    const [lumpSum] = reconcileSipImports([one], [folio('2026-11-10', 180, { statementDate: '2026-10-31', quantity: 100 })])
    expect(lumpSum.instalments?.[0]).toMatchObject({ imported: { accountId: 'f1' } })
    expect(lumpSum.instalments?.[0]).not.toHaveProperty('imported.units')
  })
})

describe('SIP import decisions and persistence', () => {
  const review = { accountId: 'f1', importId: 's-2026-11-10', statementDate: '2026-11-10' }
  const one: SipPlan = { ...plan, instalments: [recorded('2026-11-05', 50)] }
  const imported = folio('2026-11-10', 120, { statementDate: '2026-10-31', quantity: 120 })

  it('stores Yes as an account claim, and Not yet only suppresses that import revision', () => {
    const yes = answerSipImport(one, '2026-11-05', review, true)
    expect(yes.instalments?.[0]).toMatchObject({ imported: review })
    const notYet = answerSipImport(one, '2026-11-05', review, false)
    expect(sipImportQuestions([notYet], [imported])).toEqual([])
    const newer = folio('2026-11-12', 120, { statementDate: '2026-11-10', quantity: 120 }, { importId: 's-2026-11-12' })
    expect(sipImportQuestions([notYet], [newer])).toHaveLength(1)
    expect(JSON.parse(JSON.stringify(notYet))).toMatchObject({ instalments: [{ review: [review] }] })
  })

  it('releases claims on undo or account removal without releasing claims for an unrelated account change', () => {
    const claimed = answerSipImport(one, '2026-11-05', review, true)
    expect(reconcileSipImports([claimed], [imported])[0].instalments?.[0]).toHaveProperty('imported')
    expect(reconcileSipImports([claimed], [folio('2026-10-31')])[0].instalments?.[0]).not.toHaveProperty('imported')
    const released = reconcileSipImports([claimed], [folio('2026-10-31')])[0]
    expect(applySipEstimates(investmentWorkspace.prepareHoldings([folio('2026-10-31')]), [released]).positions[0].quantity).toBe(170)
    expect(reconcileSipImports([claimed], [folio('2026-11-20', 120, { statementDate: '2026-11-10', quantity: 120 }, { id: 'other' }), imported])[0].instalments?.[0]).toHaveProperty('imported')
    expect(reconcileSipImports([claimed], [folio('2026-10-31')])[0].instalments?.[0].status).toBe('recorded')
  })

  it('carries a claim through newer same-account revisions and only releases it when the claiming import is undone', () => {
    const claimed = answerSipImport(one, '2026-11-05', review, true)
    const firstRevision = folio('2026-11-10', 170, { statementDate: '2026-10-31', quantity: 120 }, { id: 'f1', importId: review.importId })
    const secondRevision = folio('2026-11-20', 170, { statementDate: '2026-11-10', quantity: 170 }, { id: 'f1', importId: 's-2026-11-20', previousId: review.importId })
    const [carried] = reconcileSipImports([claimed], [secondRevision])
    expect(carried.instalments?.[0]).toMatchObject({ imported: { accountId: 'f1', importId: review.importId, carriedImportIds: ['s-2026-11-20'] } })
    expect(applySipEstimates(investmentWorkspace.prepareHoldings([secondRevision]), [carried]).positions[0].quantity).toBe(170)
    const [undoneSuccessor] = reconcileSipImports([carried], [firstRevision])
    expect(undoneSuccessor.instalments?.[0]).toHaveProperty('imported.importId', review.importId)
    const [undoneClaim] = reconcileSipImports([undoneSuccessor], [folio('2026-10-31', 120, undefined, { id: 'f1' })])
    expect(undoneClaim.instalments?.[0]).not.toHaveProperty('imported')
    expect(applySipEstimates(investmentWorkspace.prepareHoldings([folio('2026-10-31', 120)]), [undoneClaim]).positions[0].quantity).toBe(170)
  })

  it('keeps accountless claims created by an older version', () => {
    const legacy: SipPlan = { ...one, instalments: [{ ...one.instalments![0] as Extract<NonNullable<SipPlan['instalments']>[number], { status: 'recorded' }>, imported: { statementDate: '2026-11-10' } }] }
    expect(reconcileSipImports([legacy], [folio('2026-11-30')])[0].instalments?.[0]).toHaveProperty('imported.statementDate', '2026-11-10')
    expect(reconcileSipImports([legacy], [folio('2026-10-31')])[0].instalments?.[0]).not.toHaveProperty('imported')
  })
})
