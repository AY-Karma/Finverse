// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InvestmentSnapshot } from '../investmentWorkspace'
import { DayVsMarket } from './DayVsMarket'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const state = vi.hoisted(() => ({ index: {} as Record<string, unknown> }))
vi.mock('../useMarketIndexQuotes', () => ({ useMarketIndexQuotes: () => state.index }))

let root: Root
let container: HTMLDivElement
beforeEach(() => { container = document.createElement('div'); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()) })

const nifty = (pct: number | null, at = '2026-12-24T15:30:00+05:30', extra = {}) => {
  state.index = { quotes: { '^NSEI': { price: 26000, change: null, pct, at: Date.parse(at) } }, unavailable: [], loading: false, ...extra }
}
async function read(dailyChangePct: number | null, hide = false, dailyChangeDate: string | null = '2026-12-24', indexIds = ['nifty-50', 'nifty-bank']) {
  await act(async () => root.render(<DayVsMarket snapshot={{ dailyChangePct, dailyChangeDate } as InvestmentSnapshot} allowed hide={hide} indexIds={indexIds} />))
  const strong = container.querySelector('strong')!
  return [strong.textContent, container.querySelector('small')!.textContent, strong.className]
}

it('says how far the holdings led or trailed the index in the same session', async () => {
  nifty(-0.8)
  expect(await read(-1.22)).toEqual(['0.42 pts behind', '−1.22% vs −0.80%', 'down'])
  expect(await read(0.3)).toEqual(['1.10 pts ahead', '+0.30% vs −0.80%', 'up'])
  expect(await read(-0.8)).toEqual(['In line', '−0.80% vs −0.80%', ''])
  // The gap is the one between the two rounded figures on screen.
  nifty(0.004)
  expect((await read(0.006))[0]).toBe('0.01 pts ahead')
})

it('never compares different sessions or missing quotes', async () => {
  nifty(0.5, '2026-12-23T15:30:00+05:30')
  expect(await read(1)).toEqual(['—', 'Awaiting index', ''])
  nifty(0.5, '2026-12-28T10:00:00+05:30')
  expect(await read(1)).toEqual(['—', 'Awaiting updates', ''])
  nifty(0.5)
  expect(await read(null)).toEqual(['—', 'Awaiting updates', ''])
  nifty(null)
  expect(await read(1)).toEqual(['—', 'Awaiting index', ''])
  nifty(0.5, undefined, { quotes: {}, loading: true })
  expect(await read(1)).toEqual(['—', 'Loading index', ''])
})

it('keeps a saved quote of the same session when a refresh fails', async () => {
  nifty(0.5, undefined, { unavailable: ['^NSEI'] })
  expect((await read(1))[0]).toBe('0.50 pts ahead')
})

it('reveals nothing while values are hidden', async () => {
  nifty(-0.8)
  expect(await read(-1.22, true)).toEqual(['••••••', 'Values hidden', ''])
})

it('follows the first index chosen in Settings', async () => {
  state.index = { quotes: Object.fromEntries([['^NSEI', 0.5], ['^NSEBANK', 2]].map(([symbol, pct]) => [symbol, { price: 1, change: null, pct, at: Date.parse('2026-12-24T15:30:00+05:30') }])), unavailable: [], loading: false }
  const label = () => container.querySelector('.score-label')!.textContent
  expect((await read(1, false, '2026-12-24', ['nifty-bank', 'nifty-50']))[0]).toBe('1.00 pts behind')
  expect(label()).toBe('Day vs Bank Nifty')
  expect((await read(1, false, '2026-12-24', ['nifty-50', 'nifty-bank']))[0]).toBe('0.50 pts ahead')
  expect(label()).toBe('Day vs NIFTY 50')
})

it("matches a foreign index on its own exchange's trading day", async () => {
  const pair = ['sp-500', 'nifty-50']
  const quote = (at: string) => { state.index = { quotes: { '^GSPC': { price: 1, change: null, pct: 0.5, at: Date.parse(at) } }, unavailable: [], loading: false } }
  // New York's 24 December close is already 25 December in India.
  quote('2026-12-24T16:00:00-05:00')
  expect((await read(1, false, '2026-12-24', pair))[0]).toBe('0.50 pts ahead')
  expect(await read(1, false, '2026-12-25', pair)).toEqual(['—', 'Different days', ''])
  quote('2026-12-23T16:00:00-05:00')
  expect(await read(1, false, '2026-12-24', pair)).toEqual(['—', 'Different days', ''])
})
