import { expect, it } from 'vitest'
import type { HealthReference } from './healthReferenceProtocol'
import { investmentWorkspace } from './investmentWorkspace'
import { buildPortfolioHealth } from './portfolioHealth'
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
  return { ...result, get: (id: string) => result.rows.find((row) => row.id === id) }
}
const DIRECT = 'HDFC Flexi Cap Fund - Direct Plan - Growth'

it('flags stocks above a tenth of the portfolio, but not funds', () => {
  const { rows, get } = health([stock('TCS', 150), stock('ITC', 100), fund(DIRECT, 750)])
  expect(rows.map((row) => row.id)).toEqual(['TCS'])
  expect(get('TCS')).toMatchObject({ weight: 15, over: { weight: true }, reasons: ['A large share for one stock. Funds may hold at most 10% in one company.'] })
})

it('compares each holding with NIFTY 50 over the same dates', () => {
  const gold = fund('Gold Fund - Direct Plan - Growth', 850, 'Gold')
  const positions = [stock('TCS', 60), stock('INFY', 40), stock('NEW', 50), gold]
  // NIFTY 50 gained 10%: TCS is 20 points behind, INFY 5 behind, NEW listed too recently and gold is another market.
  const { rows, get, missing } = health(positions, {
    reference: { ...reference, earnings: { asOf: '2026-12-24', index: 20, companies: { TCS: 10, INFY: 10, NEW: 10 } } },
    spans: [span('TCS', 100, 90), span('INFY', 100, 105), span('NEW', 100, 50, '2026-09-01'), span(gold.id, 100, 50)],
  })
  expect(rows.map((row) => row.id)).toEqual(['TCS'])
  expect(get('TCS')!.gap).toBeCloseTo(-20)
  expect(missing).toEqual(['No year of prices for 1 holding'])
  expect(health([stock('TCS', 5), gold]).missing).toContain('No year of prices for 1 holding')
  expect(health([gold]).missing).toEqual([])
})

it('finds listed stocks by ISIN or symbol and never treats a failed read as clean', () => {
  const positions = [fund(DIRECT, 900), stock('TCS', 80), stock('HFCL', 15, 'INE548A01028'), { ...stock('OTHERNAME', 5, 'INE000A01011'), exchange: 'BSE' as const, providerSymbol: 'OTHERNAME.BO' }]
  const { rows, clear } = health(positions)
  expect(rows.map((row) => `${row.id} ${row.marker} ${row.reasons.join()}`)).toEqual([
    'HFCL On NSE’s watch list Long-term surveillance, stage 2. NSE may limit trading.', 'OTHERNAME On NSE’s watch list Insolvency case. NSE may limit trading.',
  ])
  expect(clear).not.toContain('None on NSE’s watch lists')
  expect(health([stock('TCS', 100)]).clear).toContain('None on NSE’s watch lists')
  const failed = health(positions, { reference: { ...reference, flags: null } })
  expect(failed.clear).not.toContain('None on NSE’s watch lists')
  expect(failed.missing).toContain('No NSE list check for any holding')
})

it('flags a P/E of at least twice the index and says what it could not rate', () => {
  const { rows, missing } = health([fund(DIRECT, 900), stock('TCS', 50), stock('INFY', 40), stock('LOSS', 10)])
  expect(rows).toMatchObject([{ id: 'INFY', earnings: 40, over: { earnings: true }, reasons: ['Expensive for its profit. NIFTY 50’s P/E is 20.0. Fast growers can deserve more.'] }])
  expect(missing).toContain('No P/E for 1 holding')
  expect(health([stock('LOSS', 100)]).clear).not.toContain('No very high P/E')
})

it('separates Regular, Direct and unnamed fund plans', () => {
  const regular = fund('SBI Small Cap Fund - Regular Plan - Growth', 100), unnamed = fund('Axis Bluechip Fund', 100)
  expect(health([fund(DIRECT, 300)]).clear).toContain('No Regular fund plans')
  expect(health([fund(DIRECT, 300), regular])).toMatchObject({ share: 25, rows: [{ id: regular.id, marker: 'Regular plan' }] })
  expect(health([unnamed])).toMatchObject({ rows: [], missing: expect.arrayContaining(['No plan name for 1 holding']) })
  expect(health([unnamed]).clear).not.toContain('No Regular fund plans')
})

it('counts a holding once in the total and puts NSE’s lists, then the most problems, first', () => {
  const positions = [fund(DIRECT, 700), stock('TCS', 90), stock('INFY', 190), stock('HFCL', 20, 'INE548A01028')]
  const spans = [span(DIRECT, 100, 110), span('TCS', 100, 60), span('INFY', 100, 60), span('HFCL', 100, 110)]
  const result = health(positions, { spans })
  expect(result.share).toBeCloseTo(30)
  expect(result.rows.map((row) => `${row.id} ${row.reasons.length}`)).toEqual(['HFCL 1', 'INFY 3', 'TCS 1'])
})

it('gives no total while loading, or when nothing was found but a check has no answer', () => {
  const clean = [fund(DIRECT, 950), stock('TCS', 50)]
  const spans = [span(DIRECT, 100, 110), span('TCS', 100, 110)]
  expect(health(clean, { spans })).toMatchObject({ share: 0, missing: [] })
  expect(health(clean).share).toBeNull()
  expect(health([stock('TCS', 100)], { spans, referenceLoading: true }).share).toBeNull()
  // Nothing is called missing while it is still loading.
  expect(health(clean, { reference: null, referenceLoading: true, historyLoading: true }).missing).toEqual([])
})

it('leaves out checks that do not apply and follows a corrected type', () => {
  expect(health([fund(DIRECT, 100)], { spans: [span(DIRECT, 100, 110)] }).clear).toEqual(['None far behind NIFTY 50', 'No Regular fund plans'])
  expect(health([])).toMatchObject({ applies: false })
  const etf = stock('NIFTYBEES', 100)
  expect(health([etf], { positions: [{ ...etf, type: 'etf' }] }).rows).toEqual([])
})

it('says what a clean result means instead of repeating the warning', () => {
  const { rows, clear } = health([fund(DIRECT, 950), stock('TCS', 50)], { spans: [span(DIRECT, 100, 110), span('TCS', 100, 110)] })
  expect(rows).toEqual([])
  expect(clear).toEqual(['No stock above 10%', 'None far behind NIFTY 50', 'No very high P/E', 'None on NSE’s watch lists', 'No Regular fund plans'])
})
