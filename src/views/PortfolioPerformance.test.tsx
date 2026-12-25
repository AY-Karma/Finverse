// @vitest-environment jsdom
import { Activity, act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { investmentWorkspace } from '../investmentWorkspace'
import type { PortfolioBackcastHistory } from '../portfolioBackcast'
import { loadSettings } from '../store'
import type { Position, PortfolioSnapshot } from '../types'
import type { useStore } from '../useStore'
import { PortfolioPerformance } from './PortfolioPerformance'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore>, build: vi.fn() }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('../portfolioBackcast', async (original) => ({ ...await original<typeof import('../portfolioBackcast')>(), buildPortfolioBackcast: state.build }))
vi.mock('./TwoLineChart', () => ({
  TwoLineChart: ({ points, names, since }: ComponentProps<typeof import('./TwoLineChart').TwoLineChart>) => (
    <div data-chart={names.join(',')} data-count={points.length} data-latest={points[points.length - 1].main}><span className="since">{since}</span></div>
  ),
}))

let root: Root | undefined
let container: HTMLDivElement
type Scope = 'all' | 'equity' | 'mutual'
const defaultPositions: Position[] = [{ id: 'a', ticker: 'AAA', name: 'AAA', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }]
/** One point a day for `days`, rising by one a day to `last`. */
const daily = (days: number, last: number) => Array.from({ length: days }, (_, index) => ({ at: Date.parse('2026-09-29T00:00:00+05:30') - (days - 1 - index) * 86_400_000, value: last - days + 1 + index, invested: 100 }))
const points = (values = [200, 220]) => values.map((value, index) => ({ at: Date.parse(`2026-09-${28 + index}T00:00:00+05:30`), value, invested: 100 }))

async function renderPerformance(backcast = points(), options: { positions?: Position[]; history?: PortfolioSnapshot[]; scope?: Scope; allowExternalData?: boolean } = {}) {
  const positions = options.positions ?? defaultPositions
  state.store = {
    snapshot: investmentWorkspace.readSnapshot({ folios: [{ id: 'test', name: 'Test', importedAt: 0, positions }], quotes: {}, history: options.history ?? [] }),
    settings: { ...loadSettings(), allowExternalData: options.allowExternalData ?? true },
  } as ReturnType<typeof useStore>
  state.build.mockResolvedValue({ points: backcast, coveredPositions: positions, holdingsIncluded: positions.length, holdingsTotal: positions.length })
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root!.render(<PortfolioPerformance scope={options.scope} />))
}

const rerender = async (scope?: Scope) => act(async () => root!.render(<PortfolioPerformance scope={scope} />))
const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label)!

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null) })

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

it('reuses loaded history when returning to the page and refreshes it after five minutes', async () => {
  const now = vi.spyOn(Date, 'now')
  const startedAt = Date.now()
  now.mockReturnValue(startedAt)
  await renderPerformance()
  const show = (visible: boolean) => act(async () => root!.render(<Activity mode={visible ? 'visible' : 'hidden'}><PortfolioPerformance /></Activity>))
  await show(true)
  const initialCalls = state.build.mock.calls.length
  await show(false)
  await show(true)
  expect(state.build).toHaveBeenCalledTimes(initialCalls)
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('220')
  await show(false)
  now.mockReturnValue(startedAt + 5 * 60_000 + 1)
  await show(true)
  expect(state.build).toHaveBeenCalledTimes(initialCalls + 1)
})

it('restores each loaded holding scope immediately without rebuilding its history', async () => {
  const fund: Position = { id: 'fund', ticker: 'FUND', name: 'Fund', type: 'mutual-fund', quantity: 1, buyPrice: 50, invested: 50, lastPrice: 60 }
  const positions = [...defaultPositions, fund]
  await renderPerformance(points([200, 220]), { positions })
  state.build.mockImplementation(async (selected: Position[]) => ({
    points: points(selected[0].type === 'mutual-fund' ? [50, 60] : [150, 160]),
    coveredPositions: selected, holdingsIncluded: selected.length, holdingsTotal: selected.length,
  }))
  await rerender('equity')
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('160')
  await rerender('mutual')
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('60')
  expect(state.build).toHaveBeenCalledTimes(3)
  state.build.mockImplementation(() => new Promise<PortfolioBackcastHistory>(() => {}))
  for (const [scope, expected] of [['all', '220'], ['equity', '160'], ['mutual', '60']] as const) {
    await rerender(scope)
    expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe(expected)
    expect(container.textContent).not.toContain('Loading past prices')
  }
  expect(state.build).toHaveBeenCalledTimes(3)
})

it('rebuilds a cached scope after its holding quantity changes', async () => {
  await renderPerformance()
  const positions = state.store.snapshot.positions.map((position) => ({ ...position, quantity: 2 }))
  state.store.snapshot = { ...state.store.snapshot, positions }
  state.build.mockResolvedValueOnce({ points: points([400, 440]), coveredPositions: positions, holdingsIncluded: 1, holdingsTotal: 1 })
  await rerender()
  expect(state.build).toHaveBeenCalledTimes(2)
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('440')
})

it('lets saved balances remain available offline with the cash-flow explanation', async () => {
  const history = [100, 200].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: value, pnl: 0, holdingCount: index + 1 }))
  await renderPerformance([], { history, allowExternalData: false })
  expect(state.build).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Market data paused')
  await act(async () => button('Recorded').click())
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('200')
  expect(container.textContent).toContain('Balances include cash flows and account changes.')
  // Added money is not a return, so the change is an amount, not a percentage.
  expect(container.querySelector('.since')?.textContent).toBe('+₹100.00 since ')
})

it('discloses partial backcast coverage and hides it in recorded or private views', async () => {
  const positions = [...defaultPositions, { ...defaultPositions[0], id: 'b', ticker: 'BBB' }]
  const history = [100, 200].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: value, pnl: 0, holdingCount: 2 }))
  state.build.mockResolvedValueOnce({ points: points(), coveredPositions: positions.slice(0, 1), holdingsIncluded: 1, holdingsTotal: 2 })
  await renderPerformance(points(), { positions, history })
  expect(container.querySelector('.performance-coverage')?.textContent).toBe(' · 1 of 2 holdings, 50% of your portfolio')
  state.store.settings.hideValues = true
  await rerender()
  expect(container.querySelector('.performance-coverage')).toBeNull()
  state.store.settings.hideValues = false
  await act(async () => button('Recorded').click())
  expect(container.querySelector('.performance-coverage')).toBeNull()
})

it('filters backcast holdings by scope and keeps full-portfolio recorded balances out of a filtered view', async () => {
  const positions: Position[] = [...defaultPositions, { id: 'fund', ticker: 'FUND', name: 'Fund', type: 'mutual-fund', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }]
  const history = [100, 200].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: value, pnl: 0, holdingCount: 2 }))
  await renderPerformance(points(), { positions, history })
  await act(async () => button('Recorded').click())
  expect(button('Recorded').getAttribute('aria-pressed')).toBe('true')
  await rerender('mutual')
  expect(state.build.mock.lastCall?.[0].map((position: Position) => position.type)).toEqual(['mutual-fund'])
  // Recorded balances cover all holdings, so a filtered view offers no choice.
  expect(button('Recorded')).toBeUndefined()
  await rerender('equity')
  expect(state.build.mock.lastCall?.[0].map((position: Position) => position.ticker)).toEqual(['AAA'])
})

it('removes chart geometry, values and observation dates while masking is enabled', async () => {
  await renderPerformance()
  expect(container.querySelector('[data-chart]')).not.toBeNull()
  state.store.settings.hideValues = true
  await rerender()
  expect(container.textContent).toContain('Values are hidden')
  expect(container.querySelector('[data-chart], .performance-answer, .performance-periods, .up, .down')).toBeNull()
  expect(container.innerHTML).not.toMatch(/220|Sept|₹/)
  state.store.settings.hideValues = false
  await rerender()
  expect(container.querySelector('[data-chart]')).not.toBeNull()
  expect(state.build).toHaveBeenCalledTimes(1)
})

it('retains useful history after failure and cancels a retry without accepting its late result', async () => {
  await renderPerformance(daily(364, 220))
  state.build.mockRejectedValueOnce(new Error('Network unavailable'))
  await act(async () => button('All').click())
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('220')
  expect(container.textContent).toContain('Update failed. Showing saved prices.')
  let resolve!: (history: PortfolioBackcastHistory) => void
  state.build.mockImplementationOnce(() => new Promise<PortfolioBackcastHistory>((done) => { resolve = done }))
  await act(async () => button('Retry history').click())
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('220')
  const signal = state.build.mock.lastCall?.[3] as AbortSignal
  await act(async () => button('Cancel update').click())
  expect(signal.aborted).toBe(true)
  await act(async () => resolve({ points: points([800, 900]), coveredPositions: defaultPositions, holdingsIncluded: 1, holdingsTotal: 1 }))
  expect(container.querySelector('[data-chart]')?.getAttribute('data-latest')).toBe('220')
  expect(container.textContent).not.toContain('Updating past prices')
})

it('leads with the gain on what was invested, and gives the chosen period its own change', async () => {
  await renderPerformance(daily(364, 400))
  expect(container.querySelector('.performance-answer')?.textContent).toBe('300.0%above what you invested')
  expect(container.querySelector('.performance-answer .up')).not.toBeNull()
  // The first close can fall a few days inside a year that is otherwise complete.
  expect([...container.querySelectorAll('.performance-periods button')].map((item) => item.textContent)).toEqual(['1M', '3M', '6M', '1Y', 'All'])
  expect(button('1Y').getAttribute('aria-pressed')).toBe('true')
  await act(async () => button('1M').click())
  expect(container.querySelector('[data-chart]')?.getAttribute('data-count')).toBe('31')
  expect(container.querySelector('.since')?.textContent).toBe('+8.1% since ')
})

it('says when the value is below or level with the cost, or the cost is unknown', async () => {
  const answer = async (history: ReturnType<typeof points>) => {
    await renderPerformance(history)
    const text = container.querySelector('.performance-answer')?.textContent, tone = container.querySelector('.performance-answer strong')?.className, chart = container.querySelector('[data-chart]')?.getAttribute('data-chart')
    await act(async () => root!.unmount())
    root = undefined
    return [text, tone, chart]
  }
  expect(await answer(points([120, 80]))).toEqual(['20.0%below what you invested', 'down', 'Value,Invested'])
  expect(await answer(points([120, 100]))).toEqual(['Levelwith what you invested', '', 'Value,Invested'])
  expect(await answer(points([120, 100]).map((point) => ({ ...point, invested: 0 })))).toEqual(['Invested amount unavailable', undefined, 'Value,'])
})

it('asks for the full history only when All is chosen', async () => {
  await renderPerformance(daily(364, 220))
  expect(state.build.mock.lastCall?.[2]).toBe(366)
  await act(async () => button('6M').click())
  expect(state.build).toHaveBeenCalledTimes(1)
  await act(async () => button('All').click())
  expect(state.build.mock.lastCall?.[2]).toBe(3 * 366)
})
