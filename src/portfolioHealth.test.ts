import { expect, it } from 'vitest'
import type { HealthReference } from './healthReferenceProtocol'
import { investmentWorkspace } from './investmentWorkspace'
import { buildPortfolioHealth, type HealthCheckId } from './portfolioHealth'
import type { Position } from './types'

const stock = (ticker: string, value: number, sector?: string, isin = `INE${ticker.padEnd(6, '0').slice(0, 6)}010`): Position => ({
  id: ticker, ticker, name: ticker, type: 'stock', quantity: 1, buyPrice: value, invested: value, lastPrice: value,
  exchange: 'NSE', providerSymbol: `${ticker}.NS`, currency: 'INR', isin, sector,
})
const fund = (name: string, value: number, category = 'Flexi Cap'): Position => ({
  id: name, ticker: name, name, type: 'mutual-fund', quantity: 1, buyPrice: value, invested: value, lastPrice: value, currency: 'INR', category,
})
const reference: HealthReference = {
  flags: [{ symbol: 'HFCL', isin: 'INE548A01028', level: 'watch', label: 'Long-term surveillance, stage 2' }, { symbol: 'BAD', isin: 'INE000A01011', level: 'high', label: 'Insolvency case' }],
  earnings: { asOf: '2026-12-24', index: 20, companies: { TCS: 10, INFY: 40 } },
}
const nifty = [{ date: '2025-12-24', close: 100 }, { date: '2026-12-24', close: 110 }]
const span = (positionId: string, from: number, to: number, start = '2025-12-24') => ({ positionId, from: { date: start, close: from }, to: { date: '2026-12-24', close: to } })

function health(positions: Position[], input: Partial<Parameters<typeof buildPortfolioHealth>[0]> = {}) {
  const snapshot = investmentWorkspace.readSnapshot({ folios: [{ id: 'f', name: 'F', importedAt: 0, positions }], quotes: {} })
  const checks = buildPortfolioHealth({ snapshot, reference, referenceLoading: false, spans: [], nifty, historyLoading: false, ...input })
  return { checks, get: (id: HealthCheckId) => checks.find((check) => check.id === id) }
}

it('rates the biggest stock and sector against the whole portfolio', () => {
  const { get } = health([stock('TCS', 150, 'IT'), stock('INFY', 150, 'IT'), stock('ITC', 50, 'FMCG'), fund('Parag Parikh Flexi Cap Fund - Direct Plan - Growth', 650)])
  expect(get('biggest-stock')).toMatchObject({ status: 'watch', reading: '15.0%' })
  expect(get('biggest-sector')).toMatchObject({ status: 'watch', reading: '30.0%', summary: 'IT is your largest sector.' })
  expect(health([stock('TCS', 100)]).get('biggest-sector')).toMatchObject({ status: 'unavailable' })
})

it('compares each holding with NIFTY 50 over the same dates', () => {
  const positions = [stock('TCS', 60), stock('INFY', 40), stock('NEW', 500), fund('Gold Fund - Direct Plan - Growth', 900, 'Gold')]
  // NIFTY 50 gained 10%: TCS is 20 points behind, INFY 5 behind, NEW listed too recently and gold is another market.
  const { get } = health(positions, { spans: [span('TCS', 100, 90), span('INFY', 100, 105), span('NEW', 100, 50, '2026-09-01')] })
  expect(get('behind-market')).toMatchObject({ status: 'high', reading: '60.0%', holdings: [{ id: 'TCS', detail: '20 points behind' }] })
  expect(get('behind-market')!.summary).toContain('1 without a year of prices')
  expect(health(positions).get('behind-market')!.status).toBe('unavailable')
  expect(health([positions[3]]).get('behind-market')).toBeUndefined()
})

it('finds listed stocks by ISIN or symbol and never treats a failed read as clean', () => {
  const positions = [stock('TCS', 100), stock('HFCL', 50, undefined, 'INE548A01028'), { ...stock('OTHERNAME', 5, undefined, 'INE000A01011'), exchange: 'BSE' as const, providerSymbol: 'OTHERNAME.BO' }]
  expect(health(positions).get('surveillance')).toMatchObject({ status: 'high', reading: '2 stocks', holdings: [{ detail: 'Insolvency case' }, { id: expect.stringContaining('HFCL') }] })
  expect(health([stock('TCS', 100)]).get('surveillance')).toMatchObject({ status: 'good', reading: 'None' })
  expect(health(positions, { reference: { ...reference, flags: null } }).get('surveillance')!.status).toBe('unavailable')
})

it('weighs P/E by total profit and discloses what is left out', () => {
  // ₹100 at 10 and ₹100 at 40 earn ₹12.50 a year: 200 ÷ 12.5 = 16.
  expect(health([stock('TCS', 100), stock('INFY', 100), stock('LOSS', 10)]).get('earnings')).toMatchObject({ status: 'good', reading: 'P/E 16.0', summary: 'NIFTY 50 is at 20.0. 1 stock left out.' })
  expect(health([stock('INFY', 100)]).get('earnings')!.status).toBe('high')
  expect(health([stock('INFY', 10), stock('LOSS', 100)]).get('earnings')!.status).toBe('unavailable')
})

it('separates Regular, Direct and unnamed fund plans', () => {
  const direct = fund('HDFC Flexi Cap Fund - Direct Plan - Growth', 300)
  expect(health([direct]).get('fund-plans')).toMatchObject({ status: 'good', reading: 'All Direct' })
  expect(health([direct, fund('SBI Small Cap Fund - Regular Plan - Growth', 100)]).get('fund-plans')).toMatchObject({ status: 'watch', reading: '1 Regular', summary: '25.0% of your fund money pays a commission.' })
  expect(health([direct, fund('Axis Bluechip Fund', 100)]).get('fund-plans')!.status).toBe('unavailable')
})

it('leaves out checks that do not apply, puts problems first and follows a corrected type', () => {
  expect(health([fund('HDFC Flexi Cap Fund - Direct Plan - Growth', 100)]).checks.map((check) => check.id).sort()).toEqual(['behind-market', 'fund-plans'])
  const mixed = health([stock('TCS', 100, 'IT')]).checks.map((check) => check.status)
  expect(mixed).toEqual([...mixed].sort((a, b) => ['high', 'watch', 'good', 'unavailable'].indexOf(a) - ['high', 'watch', 'good', 'unavailable'].indexOf(b)))
  const etf = stock('NIFTYBEES', 100)
  expect(health([etf], { positions: [{ ...etf, type: 'etf' }] }).get('biggest-stock')).toBeUndefined()
})
