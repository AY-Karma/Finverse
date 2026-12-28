// @vitest-environment jsdom
import { Activity, act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { investmentWorkspace } from '../investmentWorkspace'
import { loadSettings } from '../store'
import type { Position, PortfolioSnapshot } from '../types'
import type { PortfolioBackcastHistory } from '../portfolioBackcast'
import type { useStore } from '../useStore'
import { quoteKey } from '../valuation'
import { InsightsView } from './InsightsView'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore>, build: vi.fn(), benchmark: vi.fn(), chart: vi.fn(), classification: vi.fn(), history: vi.fn() }))
vi.mock('../marketCapReference', () => ({ loadMarketCapReference: state.classification, getCachedMarketCapReference: () => null }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('../portfolioBackcast', async (original) => ({ ...await original<typeof import('../portfolioBackcast')>(), buildPortfolioBackcast: state.build }))
vi.mock('../marketData', async (original) => ({ ...await original<typeof import('../marketData')>(), marketData: { benchmarkHistory: state.benchmark, history: state.history } }))
vi.mock('./MarketComparisonSummary', async (original) => ({ ...await original<typeof import('./MarketComparisonSummary')>(), ComparisonChart: (props: ComponentProps<typeof import('./MarketComparisonSummary').ComparisonChart>) => {
  state.chart(props)
  const last = props.points[props.points.length - 1]
  return <div data-chart="comparison" data-portfolio={last.portfolio.toFixed(1)} data-benchmark={last.benchmark.toFixed(1)} />
} }))

let root: Root | undefined
let container: HTMLDivElement

beforeEach(() => {
  state.classification.mockResolvedValue({ records: [] })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

async function renderInsights(backcast: PortfolioBackcastHistory['points'], history: PortfolioSnapshot[] = [], positions: Position[] = [{ id: 'a', ticker: 'AAA', name: 'AAA', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }]) {
  const folios = [{ id: 'test', name: 'Test', importedAt: 0, positions }]
  state.store = { snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {}, history }), settings: { ...loadSettings(), allowExternalData: true } } as ReturnType<typeof useStore>
  state.build.mockResolvedValue({ points: backcast, coveredPositions: positions, holdingsIncluded: 1, holdingsTotal: 1 })
  state.benchmark.mockResolvedValue([{ date: '2026-01-01', close: 100 }, { date: '2026-03-01', close: 100 }])
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
}

const figure = (kind: 'portfolio' | 'benchmark') => container.querySelector('[data-chart]')?.getAttribute(`data-${kind}`)
/** The answer as it reads, ending in the name on the picker. */
const verdict = () => [...container.querySelectorAll('.comparison-verdict > strong, .comparison-verdict > span, .comparison-verdict summary > strong')].map((node) => node.textContent).join(' ')

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

it('removes comparison geometry and readouts while masked and restores loaded results without refetching', async () => {
  await renderInsights([
    { at: Date.UTC(2026, 0, 1), value: 100, invested: 100 },
    { at: Date.UTC(2026, 2, 1), value: 115, invested: 100 },
  ])
  expect(container.querySelector('[data-chart="comparison"]')).not.toBeNull()
  const requests = { backcast: state.build.mock.calls.length, benchmark: state.benchmark.mock.calls.length }
  state.store = { ...state.store, settings: { ...state.store.settings, hideValues: true } }
  state.chart.mockClear()
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  const comparison = container.querySelector('.performance-comparison')!
  expect(comparison.querySelector('[data-chart], .comparison-verdict > strong, [style]')).toBeNull()
  expect(comparison.textContent).toContain('Values are hidden')
  expect(state.chart).not.toHaveBeenCalled()
  state.store = { ...state.store, settings: { ...state.store.settings, hideValues: false } }
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(container.querySelector('[data-chart="comparison"]')).not.toBeNull()
  expect(state.build).toHaveBeenCalledTimes(requests.backcast)
  expect(state.benchmark).toHaveBeenCalledTimes(requests.benchmark)
})

it('keeps the last applied custom contribution results through incomplete dates and revisiting Insights', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-04T18:00:00+05:30'))
  state.history.mockResolvedValue([{ date: '2026-09-30', close: 100 }, { date: '2026-11-04', close: 110 }])
  await renderInsights([])
  const show = (visible: boolean) => act(async () => root!.render(<Activity mode={visible ? 'visible' : 'hidden'}><InsightsView onRequestImport={vi.fn()} /></Activity>))
  await show(true)
  const period = container.querySelector<HTMLSelectElement>('[aria-label="Return contribution period"]')!
  await act(async () => { period.value = 'custom'; period.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(state.history).not.toHaveBeenCalled()
  const input = container.querySelector<HTMLInputElement>('[aria-label="Contribution start date"]')!
  const setDate = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await setDate('2026-10-01')
  expect(container.querySelector('.holding-move-summary > strong')?.textContent).toBe('+₹10.00')
  expect(state.history).toHaveBeenCalledOnce()
  await setDate('')
  await setDate('2026-12-31')
  expect(container.querySelector('.holding-move-summary > strong')?.textContent).toBe('+₹10.00')
  expect(state.history).toHaveBeenCalledOnce()
  await show(false)
  await show(true)
  expect(container.querySelector('.holding-move-summary > strong')?.textContent).toBe('+₹10.00')
  expect(container.querySelector<HTMLSelectElement>('[aria-label="Return contribution period"]')?.value).toBe('custom')
  expect(state.history).toHaveBeenCalledOnce()
})

it('keeps the session coverage on stocks and ETFs until same-session NAVs publish', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-30T18:00:00+05:30'))
  const positions: Position[] = [
    { id: 'stock', ticker: 'STOCK', name: 'Stock', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120 },
    { id: 'etf', ticker: 'ETF', name: 'ETF', type: 'etf', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 110 },
    { id: 'fund', ticker: 'Fund Direct Growth', name: 'Fund Direct Growth', type: 'mutual-fund', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 150, mfScheme: { code: 990, name: 'Fund Direct Growth', source: 'confirmed' } },
  ]
  await renderInsights([], [], positions)
  const folios = [{ id: 'session', name: 'Mixed', importedAt: 1, positions }]
  const quotes = {
    [quoteKey(positions[0])]: { price: 120, change: 10, at: Date.parse('2026-10-30T12:00:00+05:30'), source: 'yahoo' as const },
    [quoteKey(positions[1])]: { price: 110, change: -3, at: Date.parse('2026-10-30T12:00:00+05:30'), source: 'yahoo' as const },
    [quoteKey(positions[2])]: { price: 150, change: 2, at: Date.parse('2026-10-29T00:00:00+05:30'), source: 'nav' as const },
  }
  state.store.snapshot = investmentWorkspace.readSnapshot({ folios, quotes })
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  const movers = [...container.querySelectorAll('section')].find((section) => section.querySelector('.panel-title')?.textContent === 'What moved your portfolio')!
  expect(movers.textContent).toContain('2 of 2 stocks + ETFs')
  const published = { ...quotes, [quoteKey(positions[2])]: { ...quotes[quoteKey(positions[2])], at: Date.parse('2026-10-30T00:00:00+05:30') } }
  state.store.snapshot = investmentWorkspace.readSnapshot({ folios, quotes: published })
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(movers.textContent).toContain('3 of 3 session holdings')
  state.store.settings.hideValues = true
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(movers.textContent).not.toMatch(/3 of 3|session holdings/)
})

it('rebases both comparison returns on the first shared date when the benchmark has a holiday', async () => {
  state.benchmark.mockResolvedValueOnce([{ date: '2026-09-08', close: 100 }, { date: '2026-09-09', close: 110 }])
  await renderInsights([100, 200, 220].map((value, index) => ({ at: Date.parse(`2026-09-0${7 + index}T00:00:00+05:30`), value, invested: 100 })))
  expect(figure('portfolio')).toBe('10.0')
  expect(figure('benchmark')).toBe('10.0')
  expect(verdict()).toBe('Level with NIFTY 50')
})

it('narrows the comparison to the chosen period and rebases both returns on its first day', async () => {
  const day = 24 * 60 * 60 * 1000
  const start = Date.now() - 100 * day
  const dates = [0, 80, 100].map((offset) => new Date(start + offset * day + 5.5 * 3600000).toISOString().slice(0, 10))
  state.benchmark.mockResolvedValueOnce(dates.map((date, index) => ({ date, close: [100, 120, 110][index] })))
  await renderInsights([0, 80, 100].map((offset, index) => ({ at: start + offset * day, value: [100, 150, 135][index], invested: 100 })))
  expect(figure('portfolio')).toBe('35.0')
  expect(figure('benchmark')).toBe('10.0')
  const periods = [...container.querySelectorAll<HTMLButtonElement>('.comparison-periods button')]
  expect(periods.map((button) => button.textContent)).toEqual(['1M', '3M', 'All'])
  await act(async () => periods[1].click())
  expect(container.querySelector('.comparison-periods [aria-pressed="true"]')?.textContent).toBe('3M')
  expect(figure('portfolio')).toBe('-10.0')
  expect(figure('benchmark')).toBe('-8.3')
  expect(verdict()).toBe('1.7 points behind NIFTY 50')
  const chart = state.chart.mock.lastCall![0] as { points: unknown[] }
  expect(chart.points).toHaveLength(2)
})

it('keeps benchmark totals visible when portfolio history extends beyond the latest benchmark date', async () => {
  state.benchmark.mockResolvedValueOnce([{ date: '2026-09-28', close: 100 }, { date: '2026-09-29', close: 105 }])
  await renderInsights([200, 220, 240].map((value, index) => ({ at: Date.parse(`2026-09-${28 + index}T00:00:00+05:30`), value, invested: 100 })))
  expect(container.querySelector('[data-chart="comparison"]')).not.toBeNull()
  expect(figure('benchmark')).toBe('5.0')
  expect(figure('portfolio')).toBe('10.0')
  expect(verdict()).toBe('5.0 points ahead of NIFTY 50')
  expect(state.benchmark).toHaveBeenCalledTimes(1)
})

it('keeps benchmark totals unavailable when the series have no shared dates', async () => {
  state.benchmark.mockResolvedValueOnce([{ date: '2026-09-28', close: 100 }, { date: '2026-09-29', close: 105 }])
  await renderInsights([200, 220].map((value, index) => ({ at: Date.UTC(2026, 9, 1 + index), value, invested: 100 })))
  expect(container.querySelector('[data-chart="comparison"]')).toBeNull()
  expect(verdict()).toBe('Compared with NIFTY 50')
})

it('restores a cached benchmark when switching back before another benchmark finishes', async () => {
  await renderInsights([100, 110].map((value, index) => ({ at: Date.UTC(2026, index * 2, 1), value, invested: 100 })))
  const select = async (label: string) => act(async () => {
    const button = [...container.querySelectorAll<HTMLButtonElement>('.benchmark-menu button')].find((item) => item.querySelector('span')?.textContent === label)!
    button.click()
  })
  state.benchmark.mockImplementationOnce(() => new Promise(() => {}))
  await select('NIFTY Next 50')
  await select('NIFTY 50')
  expect(state.benchmark).toHaveBeenCalledTimes(2)
  expect(figure('benchmark')).toBe('0.0')
})

it('closes the benchmark menu on Escape and on a press outside it', async () => {
  await renderInsights([100, 110].map((value, index) => ({ at: Date.UTC(2026, index * 2, 1), value, invested: 100 })))
  const menu = container.querySelector<HTMLDetailsElement>('.benchmark-menu')!
  menu.open = true
  await act(async () => document.body.click())
  expect(menu.open).toBe(false)
  menu.open = true
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  expect(menu.open).toBe(false)
})

it('starts benchmark history while backcast is pending and cancels both when external data is disabled', async () => {
  state.build.mockImplementationOnce(() => new Promise<PortfolioBackcastHistory>(() => {}))
  await renderInsights([])
  expect(state.benchmark).toHaveBeenCalledTimes(1)
  const benchmarkSignal = state.benchmark.mock.calls[0][3] as AbortSignal
  const backcastSignal = state.build.mock.calls[0][3] as AbortSignal
  expect(benchmarkSignal.aborted).toBe(false)
  expect(backcastSignal.aborted).toBe(false)
  state.store.settings.allowExternalData = false
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(benchmarkSignal.aborted).toBe(true)
  expect(backcastSignal.aborted).toBe(true)
})

it('does not turn an account addition into benchmark returns', async () => {
  const history = [100, 200].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: value, pnl: 0, holdingCount: index + 1 }))
  await renderInsights([], history)
  expect(container.querySelector('[data-chart="comparison"]')).toBeNull()
  expect(container.textContent).toContain('Tracked balances include account changes and cash flows')
  expect(container.querySelector('[data-chart="value,invested"]')).toBeNull()
})

it('adds up the smallest sectors so the shares still cover the whole portfolio', async () => {
  await renderInsights([], [], Array.from({ length: 12 }, (_, index) => ({ id: `s${index}`, ticker: `S${index}`, name: `S${index}`, type: 'stock' as const, sector: `Sector ${index}`, quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 + index })))
  const rows = [...container.querySelectorAll('.expo-row')]
  expect(rows).toHaveLength(10)
  expect(rows[9].textContent).toContain('Other sectors')
  expect(rows[9].textContent).toContain('₹303')
})

it('hides exposure labels, counts and relative sizes while masked, then restores them', async () => {
  await renderInsights([])
  expect(container.querySelector('.expo-mix')).not.toBeNull()
  state.store.settings.hideValues = true
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  const panel = container.querySelector('.insight-panel--exposure')!
  expect(panel.querySelector('.expo-mix')).toBeNull()
  expect(panel.textContent).toContain('Values are hidden')
  state.store.settings.hideValues = false
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(panel.querySelector('.expo-mix')).not.toBeNull()
})

it('shows the rise needed to recover a loss, or how far a profit can fall', async () => {
  const holding = (lastPrice: number): Position[] => [{ id: 'a', ticker: 'AAA', name: 'AAA', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice }]
  const cell = () => { const node = container.querySelector('.insights-summary-even')!; return [node.querySelector('.score-label')?.textContent, node.querySelector('strong')?.textContent, node.querySelector('strong')?.className] }
  await renderInsights([], [], holding(80))
  expect(cell()).toEqual(['To break even', '25.00%', 'down'])
  // Neither the words nor the colour say which side of cost a hidden portfolio is on.
  state.store.settings.hideValues = true
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(cell()).toEqual(['Break-even', '••••••', ''])
  await act(async () => root!.unmount())
  await renderInsights([], [], holding(125))
  expect(cell()).toEqual(['Profit cushion', '20.00%', 'up'])
})

it('masks the portfolio summary', async () => {
  await renderInsights([100, 80].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: 100 })))
  state.store.settings.hideValues = true
  await act(async () => root!.render(<InsightsView onRequestImport={vi.fn()} />))
  expect(container.querySelector('.insights-summary-current strong')?.textContent).toBe('••••••')
  expect(container.querySelector('.insights-summary-invested strong')?.textContent).toBe('••••••')
  expect(container.querySelector('.insights-summary-pnl strong')?.textContent).toBe('••••••')
  expect(container.querySelector('.insights-summary-pnl .up, .insights-summary-pnl .down')).toBeNull()
  expect(container.querySelector('.insights-summary-even strong')?.textContent).toBe('••••••')
  expect(container.querySelector('.insights-summary-even .up, .insights-summary-even .down')).toBeNull()
})

it('retries missing portfolio history without fetching the already loaded benchmark again', async () => {
  await renderInsights([])
  const benchmarkCalls = state.benchmark.mock.calls.length
  state.build.mockResolvedValue({
    points: [
      { at: Date.UTC(2026, 0, 1), value: 100, invested: 100 },
      { at: Date.UTC(2026, 2, 1), value: 110, invested: 100 },
    ],
    coveredPositions: state.store.snapshot.positions,
    holdingsIncluded: 1, holdingsTotal: 1,
  })
  await act(async () => container.querySelector<HTMLButtonElement>('.benchmark-retry')!.click())
  expect(container.querySelector('[data-chart="comparison"]')).not.toBeNull()
  expect(state.benchmark).toHaveBeenCalledTimes(benchmarkCalls)
})
