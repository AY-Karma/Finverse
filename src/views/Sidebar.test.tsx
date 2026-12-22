// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { investmentWorkspace, type InvestmentSnapshot } from '../investmentWorkspace'
import { loadSettings } from '../store'
import type { LiveQuote, Position, Settings } from '../types'
import { quoteKey } from '../valuation'
import { Sidebar } from './Sidebar'

const state = vi.hoisted(() => ({ snapshot: {} as InvestmentSnapshot, settings: {} as Settings, setSettings: vi.fn() }))
vi.mock('../useStore', () => ({ useStore: () => state }))
vi.mock('../live', () => ({ isMarketOpen: () => true }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NAV = [{ id: 'overview', label: 'Overview' }, { id: 'insights', label: 'Insights' }] as const
const navigate = vi.fn()
const reselect = vi.fn()
let root: Root
let container: HTMLDivElement

const stock = (ticker: string): Position => ({ id: ticker, ticker, name: ticker, exchange: 'NSE', type: 'stock', quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 100 })
function hold(moves: Record<string, number>) {
  const positions = Object.keys(moves).map(stock)
  const quotes: Record<string, LiveQuote> = Object.fromEntries(positions.map((position) => [quoteKey(position), { price: 100 + moves[position.ticker], change: moves[position.ticker], changePct: moves[position.ticker], at: Date.now(), source: 'yahoo' as const }]))
  state.snapshot = investmentWorkspace.readSnapshot({ folios: [{ id: 'main', name: 'Main', importedAt: 1, positions }], quotes })
}
const render = () => act(async () => root.render(<Sidebar items={NAV} view="overview" navigate={navigate} onReselect={reselect} preload={vi.fn()} highlightsEntry={null}><main /></Sidebar>))
const query = (selector: string) => container.querySelector<HTMLElement>(selector)

beforeEach(() => {
  localStorage.clear()
  navigate.mockReset()
  reselect.mockReset()
  state.settings = { ...loadSettings(), allowExternalData: true, hideValues: false }
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()) })

it('shows the total, its move and the biggest movers by size of change', async () => {
  hold({ A: 1, B: -6, C: 3, D: 0, E: 2, F: 4, G: 0.5 })
  await render()
  expect(query('.sidebar-portfolio strong')?.textContent).toBe('₹7,045')
  expect(query('.sidebar-move b')?.textContent).toContain('+₹45.00')
  expect(query('.sidebar-market')?.textContent).toBe('Market open')
  expect([...container.querySelectorAll('.sidebar-moves-row')].map((row) => row.textContent)).toEqual(['B−6.00%', 'F+4.00%', 'C+3.00%', 'E+2.00%', 'A+1.00%'])
  await act(async () => query('.sidebar-moves')!.click())
  expect(navigate).toHaveBeenCalledWith('insights')
})

it('masks amounts and drops holdings while values are hidden', async () => {
  hold({ SECRET: 5 })
  state.settings.hideValues = true
  await render()
  expect(query('.sidebar-portfolio')?.textContent).not.toMatch(/₹|%/)
  expect(query('.sidebar-portfolio .up, .sidebar-portfolio .down')).toBeNull()
  expect(container.textContent).not.toContain('SECRET')
})

it('leaves out portfolio details with nothing imported and says when prices are paused', async () => {
  state.snapshot = investmentWorkspace.readSnapshot({ folios: [], quotes: {} })
  await render()
  expect(query('.sidebar-portfolio, .sidebar-moves')).toBeNull()
  hold({ A: 0 })
  state.settings.allowExternalData = false
  await render()
  expect(query('.sidebar-market')?.textContent).toBe('Prices paused')
  expect(query('.sidebar-moves')).toBeNull()
})

it('stays collapsed on the next visit and scrolls up when the open screen is picked again', async () => {
  hold({ A: 1 })
  await render()
  await act(async () => query('.nav-item')!.click())
  expect(reselect).toHaveBeenCalledOnce()
  await act(async () => query('[aria-label="Collapse sidebar"]')!.click())
  expect(query('.sidebar-portfolio, .sidebar-moves')).toBeNull()
  await act(async () => root.unmount())
  root = createRoot(container)
  await render()
  expect(query('[aria-label="Expand sidebar"]')?.getAttribute('aria-expanded')).toBe('false')
})
