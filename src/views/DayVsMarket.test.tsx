// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InvestmentSnapshot } from '../investmentWorkspace'
import { DayVsMarket } from './DayVsMarket'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const state = vi.hoisted(() => ({ index: {} as Record<string, unknown>, ids: vi.fn() }))
vi.mock('../useMarketIndexQuotes', () => ({ useMarketIndexQuotes: (_allowed: boolean, ids: unknown) => { state.ids(ids); return state.index } }))

let root: Root
let container: HTMLDivElement
beforeEach(() => { container = document.createElement('div'); root = createRoot(container); state.ids.mockClear() })
afterEach(async () => { await act(async () => root.unmount()) })

const nifty = (pct: number | null, at = '2026-12-24T15:30:00+05:30', extra = {}) => {
  state.index = { quotes: { '^NSEI': { price: 26000, change: null, pct, at: Date.parse(at) } }, unavailable: [], loading: false, ...extra }
}
async function read(dailyChangePct: number | null, hide = false, dailyChangeDate: string | null = '2026-12-24', indexIds?: string[]) {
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
  expect(await read(1)).toEqual(['—', 'Awaiting NIFTY 50', ''])
  nifty(0.5, '2026-12-28T10:00:00+05:30')
  expect(await read(1)).toEqual(['—', 'Awaiting updates', ''])
  nifty(0.5)
  expect(await read(null)).toEqual(['—', 'Awaiting updates', ''])
  nifty(null)
  expect(await read(1)).toEqual(['—', 'Awaiting NIFTY 50', ''])
  nifty(0.5, undefined, { quotes: {}, loading: true })
  expect(await read(1)).toEqual(['—', 'Loading NIFTY 50', ''])
})

it('keeps a saved quote of the same session when a refresh fails', async () => {
  nifty(0.5, undefined, { unavailable: ['^NSEI'] })
  expect((await read(1))[0]).toBe('0.50 pts ahead')
})

it('reveals nothing while values are hidden', async () => {
  nifty(-0.8)
  expect(await read(-1.22, true)).toEqual(['••••••', 'Values hidden', ''])
})

it("shares Overview's index request when it already includes NIFTY 50", async () => {
  nifty(0.5)
  await read(1, false, '2026-12-24', ['sp-500', 'nifty-50'])
  expect(state.ids).toHaveBeenLastCalledWith(['sp-500', 'nifty-50'])
  await read(1, false, '2026-12-24', ['sp-500', 'nifty-bank'])
  expect(state.ids).toHaveBeenLastCalledWith(undefined)
})
