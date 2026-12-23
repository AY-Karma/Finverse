// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { investmentWorkspace, type InvestmentSnapshot } from '../investmentWorkspace'
import { loadSettings } from '../store'
import type { LiveQuote, Position, Settings } from '../types'
import { quoteKey } from '../valuation'
import { Sidebar } from './Sidebar'

const state = vi.hoisted(() => ({ snapshot: {} as InvestmentSnapshot, settings: {} as Settings, setSettings: vi.fn(), history: vi.fn() }))
vi.mock('../useStore', () => ({ useStore: () => state }))
vi.mock('../live', () => ({ isMarketOpen: () => true }))
vi.mock('../marketData', () => ({ marketData: { history: state.history } }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NAV = [{ id: 'overview', label: 'Overview' }, { id: 'insights', label: 'Insights' }] as const
const navigate = vi.fn()
const reselect = vi.fn()
const openHolding = vi.fn()
let root: Root
let container: HTMLDivElement

const stock = (ticker: string): Position => ({ id: ticker, ticker, name: ticker, exchange: 'NSE', type: 'stock', quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 100 })
function hold(moves: Record<string, number>) {
  const positions = Object.keys(moves).map(stock)
  const quotes: Record<string, LiveQuote> = Object.fromEntries(positions.map((position) => [quoteKey(position), { price: 100 + moves[position.ticker], change: moves[position.ticker], changePct: moves[position.ticker], at: Date.now(), source: 'yahoo' as const }]))
  state.snapshot = investmentWorkspace.readSnapshot({ folios: [{ id: 'main', name: 'Main', importedAt: 1, positions }], quotes })
}
const render = () => act(async () => root.render(<Sidebar items={NAV} view="overview" navigate={navigate} onReselect={reselect} preload={vi.fn()} openHolding={openHolding} highlightsEntry={null}><main /></Sidebar>))
const query = (selector: string) => container.querySelector<HTMLElement>(selector)

/** A year of closes: starts at the low, peaks at the high, and the live price from `hold` decides where it sits now. */
const year = (low: number, high: number, startDaysAgo = 366) => [low, high, 100].map((close, index) => ({ date: new Date(Date.now() - [startDaysAgo, startDaysAgo / 2, 1][index] * 86_400_000).toISOString().slice(0, 10), close }))

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: !query.includes('pointer: coarse'), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  openHolding.mockReset()
  state.history.mockReset().mockResolvedValue([])
  navigate.mockReset()
  reselect.mockReset()
  state.settings = { ...loadSettings(), allowExternalData: true, hideValues: false }
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals() })

it('shows the total and its move', async () => {
  hold({ A: 1, B: -6, C: 3 })
  await render()
  expect(query('.sidebar-portfolio strong')?.textContent).toBe('₹2,980')
  expect(query('.sidebar-move b')?.textContent).toContain('−₹20.00')
  expect(query('.sidebar-market')?.title).toBe('Market open')
  expect(query('.sidebar-market .sr-only')?.textContent).toBe('Market open')
  expect(query('.sidebar-portfolio .sidebar-caption')).toBeNull()
})

it('names the day of the last move when it was not today', async () => {
  hold({ A: 1 })
  await render()
  expect(query('.sidebar-move span')?.textContent).toBe('today')
  state.snapshot = { ...state.snapshot, dailyChangeDate: new Date(Date.now() + 19_800_000 - 30 * 86_400_000).toISOString().slice(0, 10) }
  await render()
  expect(query('.sidebar-move span')?.textContent).toMatch(/^\d{1,2} \w+$/)
  const past = new Date(Date.now() + 19_800_000 - 3 * 86_400_000)
  state.snapshot = { ...state.snapshot, dailyChangeDate: past.toISOString().slice(0, 10) }
  await render()
  expect(query('.sidebar-move span')?.textContent).toBe(past.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }))
})

it('lists the holdings closest to a 1-year high or low and opens the one picked', async () => {
  hold({ TOP: 10, LOW: -9, MID: 0, FLAT: 0, NEW: 5, NONE: 0 })
  const history: Record<string, ReturnType<typeof year>> = { TOP: year(70, 105), LOW: year(90, 160), MID: year(50, 125), FLAT: year(99, 101), NEW: year(60, 106, 90) }
  state.history.mockImplementation(async (position: Position) => { if (!history[position.ticker]) throw new Error('no prices'); return history[position.ticker] })
  await render()
  expect([...container.querySelectorAll('.sidebar-range')].map((row) => row.textContent)).toEqual(['TOPAt high', 'LOW1.1% above low', 'MID20.0% below high'])
  expect(query('.sidebar-range--low .sidebar-range-track i')?.style.left).toBe('1.4%')
  await act(async () => query('.sidebar-range')!.click())
  expect(openHolding).toHaveBeenCalledWith('TOP')
})

it('leaves out each section turned off in Settings and downloads nothing for it', async () => {
  hold({ A: 1 })
  state.history.mockResolvedValue(year(80, 120))
  state.settings.sidebarYearRange = false
  await render()
  expect(query('.sidebar-portfolio')).not.toBeNull()
  expect(query('.sidebar-ranges')).toBeNull()
  expect(state.history).not.toHaveBeenCalled()
  state.settings = { ...state.settings, sidebarValue: false, sidebarYearRange: true }
  await render()
  expect(query('.sidebar-portfolio')).toBeNull()
  expect(query('.sidebar-range')).not.toBeNull()
})

it('masks amounts and drops holdings while values are hidden', async () => {
  hold({ SECRET: 5 })
  state.history.mockResolvedValue(year(80, 120))
  state.settings.hideValues = true
  await render()
  expect(query('.sidebar-portfolio')?.textContent).not.toMatch(/₹|%/)
  expect(query('.sidebar-portfolio .up, .sidebar-portfolio .down')).toBeNull()
  expect(container.textContent).not.toContain('SECRET')
})

it('leaves out portfolio details with nothing imported and says when prices are paused', async () => {
  state.snapshot = investmentWorkspace.readSnapshot({ folios: [], quotes: {} })
  await render()
  expect(query('.sidebar-portfolio, .sidebar-ranges')).toBeNull()
  hold({ A: 0 })
  state.settings.allowExternalData = false
  await render()
  expect(query('.sidebar-market')?.textContent).toBe('Prices paused')
  expect(query('.sidebar-ranges')).toBeNull()
})

it('stays collapsed on the next visit and scrolls up when the open screen is picked again', async () => {
  hold({ A: 1 })
  await render()
  await act(async () => query('.nav-item')!.click())
  expect(reselect).toHaveBeenCalledOnce()
  await act(async () => query('[aria-label="Collapse sidebar"]')!.click())
  expect(query('.sidebar-portfolio, .sidebar-ranges')).toBeNull()
  await act(async () => root.unmount())
  root = createRoot(container)
  await render()
  expect(query('[aria-label="Expand sidebar"]')?.getAttribute('aria-expanded')).toBe('false')
})
