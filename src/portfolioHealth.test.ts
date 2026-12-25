import { expect, it } from 'vitest'
import type { HealthReference } from './healthReferenceProtocol'
import { investmentWorkspace } from './investmentWorkspace'
import { buildPortfolioHealth, type HealthCheckId } from './portfolioHealth'
import type { Position } from './types'

const stock = (ticker: string, value: number, isin = `INE${ticker.padEnd(6, '0').slice(0, 6)}010`): Position => ({
  id: ticker, ticker, name: ticker, type: 'stock', quantity: 1, buyPrice: value, invested: value, lastPrice: value,
  exchange: 'NSE', providerSymbol: `${ticker}.NS`, currency: 'INR', isin,
})
const fund = (name: string, value: number, category = 'Flexi Cap'): Position => ({
  id: name, ticker: name, name, type: 'mutual-fund', quantity: 1, buyPrice: value, invested: value, lastPrice: value, currency: 'INR', category,
})
const reference: HealthReference = {
  flags: [{ symbol: 'HFCL', isin: 'INE548A01028', label: 'Long-term surveillance, stage 2' }, { symbol: 'BAD', isin: 'INE000A01011', label: 'Insolvency case' }],
  earnings: { asOf: '2026-12-24', index: 20, companies: { TCS: 10, INFY: 40 } },
}
const nifty = [{ date: '2025-12-24', close: 100 }, { date: '2026-12-24', close: 110 }]
const span = (positionId: string, from: number, to: number, start = '2025-12-24') => ({ positionId, from: { date: start, close: from }, to: { date: '2026-12-24', close: to } })

function health(positions: Position[], input: Partial<Parameters<typeof buildPortfolioHealth>[0]> = {}) {
  const snapshot = investmentWorkspace.readSnapshot({ folios: [{ id: 'f', name: 'F', importedAt: 0, positions }], quotes: {} })
  const result = buildPortfolioHealth({ snapshot, reference, referenceLoading: false, spans: [], nifty, historyLoading: false, ...input })
  return { ...result, get: (id: HealthCheckId) => result.checks.find((check) => check.id === id) }
}
const DIRECT = 'HDFC Flexi Cap Fund - Direct Plan - Growth'

it('flags stocks above a tenth of the portfolio, but not funds', () => {
  expect(health([stock('TCS', 150), stock('ITC', 100), fund(DIRECT, 750)]).get('one-stock')).toMatchObject({ share: 15, flagged: [{ detail: '15.0%' }] })
})

it('compares each holding with NIFTY 50 over the same dates', () => {
  const positions = [stock('TCS', 60), stock('INFY', 40), stock('NEW', 500), fund('Gold Fund - Direct Plan - Growth', 400, 'Gold')]
  // NIFTY 50 gained 10%: TCS is 20 points behind, INFY 5 behind, NEW listed too recently and gold is another market.
  const { get } = health(positions, { spans: [span('TCS', 100, 90), span('INFY', 100, 105), span('NEW', 100, 50, '2026-09-01')] })
  expect(get('trailing')).toMatchObject({ share: 6, flagged: [{ id: 'TCS', detail: '−20 pts' }] })
  expect(get('trailing')!.note).toContain('1 without a year of prices')
  expect(health(positions).get('trailing')!.share).toBeNull()
  expect(health([positions[3]]).get('trailing')).toBeUndefined()
})

it('finds listed stocks by ISIN or symbol and never treats a failed read as clean', () => {
  const positions = [stock('TCS', 80), stock('HFCL', 15, 'INE548A01028'), { ...stock('OTHERNAME', 5, 'INE000A01011'), exchange: 'BSE' as const, providerSymbol: 'OTHERNAME.BO' }]
  expect(health(positions).get('surveillance')).toMatchObject({ share: 20, flagged: [{ detail: 'Long-term surveillance, stage 2' }, { detail: 'Insolvency case' }] })
  expect(health([stock('TCS', 100)]).get('surveillance')!.share).toBe(0)
  expect(health(positions, { reference: { ...reference, flags: null } }).get('surveillance')!.share).toBeNull()
})

it('flags a P/E of at least twice the index and says what it could not rate', () => {
  const { get } = health([stock('TCS', 50), stock('INFY', 40), stock('LOSS', 10)])
  expect(get('earnings')).toMatchObject({ share: 40, flagged: [{ detail: 'P/E 40.0' }] })
  expect(get('earnings')!.note).toContain('1 without an earnings figure')
  expect(health([stock('LOSS', 100)]).get('earnings')!.share).toBeNull()
})

it('separates Regular, Direct and unnamed fund plans', () => {
  expect(health([fund(DIRECT, 300)]).get('regular-plans')!.share).toBe(0)
  expect(health([fund(DIRECT, 300), fund('SBI Small Cap Fund - Regular Plan - Growth', 100)]).get('regular-plans')!.share).toBe(25)
  expect(health([fund(DIRECT, 300), fund('Axis Bluechip Fund', 100)]).get('regular-plans')!.share).toBeNull()
})

it('counts a holding once in the total', () => {
  const positions = [fund(DIRECT, 700), stock('INFY', 200), stock('HFCL', 100, 'INE548A01028')]
  const spans = [span(DIRECT, 100, 110), span('INFY', 100, 60), span('HFCL', 100, 110)]
  const result = health(positions, { spans })
  // INFY is large, expensive and trailing; HFCL is only on a watch list.
  expect(result.share).toBeCloseTo(30)
})

it('gives no total while loading, or when nothing was found but a check has no answer', () => {
  const clean = [fund(DIRECT, 950), stock('TCS', 50)]
  const spans = [span(DIRECT, 100, 110), span('TCS', 100, 110)]
  expect(health(clean, { spans }).share).toBe(0)
  expect(health(clean).share).toBeNull()
  expect(health([stock('TCS', 100)], { spans, referenceLoading: true }).share).toBeNull()
})

it('leaves out checks that do not apply and follows a corrected type', () => {
  expect(health([fund(DIRECT, 100)]).checks.map((check) => check.id)).toEqual(['trailing', 'regular-plans'])
  const etf = stock('NIFTYBEES', 100)
  expect(health([etf], { positions: [{ ...etf, type: 'etf' }] }).get('one-stock')).toBeUndefined()
})

it('says what a clean result means instead of repeating the warning', () => {
  const { checks } = health([fund(DIRECT, 950), stock('TCS', 50)], { spans: [span(DIRECT, 100, 110), span('TCS', 100, 110)] })
  expect(checks.map((check) => `${check.share} ${check.note}`)).toEqual([
    '0 Nothing is 10 points or more behind NIFTY 50 over the past year.',
    '0 No stock is above 10% of your portfolio.',
    '0 No P/E is at least twice NIFTY 50’s 20.0.',
    '0 NSE has not flagged your stocks for unusual price moves, weak finances or insolvency.',
    '0 All your funds are Direct plans, which pay no commission.',
  ])
})
