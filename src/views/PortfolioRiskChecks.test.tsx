// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { investmentWorkspace } from '../investmentWorkspace'
import type { PortfolioBackcastHistory } from '../portfolioBackcast'
import { loadSettings } from '../store'
import type { Position, PortfolioSnapshot } from '../types'
import { useStore } from '../useStore'
import { usePortfolioBackcast } from '../usePortfolioBackcast'
import { effectivePrice, quoteKey } from '../valuation'
import { isRegularMarketOpen } from '../marketCalendar'
import { backcastCoverage, PortfolioRiskChecks } from './PortfolioRiskChecks'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore>, build: vi.fn() }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('../portfolioBackcast', async (original) => ({ ...await original<typeof import('../portfolioBackcast')>(), buildPortfolioBackcast: state.build }))

let root: Root | undefined
let container: HTMLDivElement
const defaultPositions: Position[] = [{ id: 'a', ticker: 'AAA', name: 'AAA', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }]
const points = (values = [200, 220]) => values.map((value, index) => ({ at: Date.parse(`2026-09-${28 + index}T00:00:00+05:30`), value, invested: 100 }))

/** Wires the risk checks the way Insights does: the shared current-holdings backcast, priced count and coverage note. */
function RiskHarness() {
  const { snapshot, settings } = useStore()
  const { backcast, history, loading } = usePortfolioBackcast({ positions: snapshot.positions, quotes: snapshot.quotes, allowExternalData: settings.allowExternalData })
  return <PortfolioRiskChecks history={history} hideValues={settings.hideValues} loading={loading} coverage={backcastCoverage(backcast)}
    pricedCount={snapshot.positions.filter((position) => effectivePrice(position, snapshot.quotes) != null).length} />
}

async function renderRisk(backcast = points(), options: { positions?: Position[]; history?: PortfolioSnapshot[] } = {}) {
  const positions = options.positions ?? defaultPositions
  state.store = {
    snapshot: investmentWorkspace.readSnapshot({ folios: [{ id: 'test', name: 'Test', importedAt: 0, positions }], quotes: {}, history: options.history ?? [] }),
    settings: { ...loadSettings(), allowExternalData: true },
  } as ReturnType<typeof useStore>
  state.build.mockResolvedValue({ points: backcast, coveredPositions: positions, holdingsIncluded: positions.length, holdingsTotal: positions.length })
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root!.render(<RiskHarness />))
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

it('updates the drop from peak with a newer quote without refetching history', async () => {
  await renderRisk()
  const position = state.store.snapshot.positions[0]
  state.store.snapshot = { ...state.store.snapshot, quotes: { [quoteKey(position)]: { price: 180, at: Date.parse('2026-10-01T15:30:00+05:30'), source: 'yahoo' } } }
  await act(async () => root!.render(<RiskHarness />))
  expect(container.querySelector('[data-risk="below-high"] .risk-reading strong')?.textContent).toBe('18.2%')
  expect(state.build).toHaveBeenCalledTimes(1)
})

it('does not substitute tracked balances for loading or unavailable risk history', async () => {
  let resolve!: (history: PortfolioBackcastHistory) => void
  state.build.mockImplementationOnce(() => new Promise<PortfolioBackcastHistory>((done) => { resolve = done }))
  const history = [100, 1000].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: value, pnl: 0, holdingCount: index + 1 }))
  await renderRisk([], { history })
  const risk = container.querySelector('.portfolio-risk-checks')!
  expect(risk.textContent).toMatch(/loading/i)
  expect(risk.querySelector('[data-risk]')).toBeNull()
  await act(async () => resolve({ points: [], coveredPositions: [], holdingsIncluded: 0, holdingsTotal: 1 }))
  expect(risk.textContent).toMatch(/unavailable/i)
  expect(risk.querySelector('[data-risk]')).toBeNull()
  expect(state.build).toHaveBeenCalledTimes(1)
})

it('does not annualize sparse monthly observations as daily returns', async () => {
  await renderRisk([100, 80, 110].map((value, index) => ({ at: Date.UTC(2026, index, 1) - 5.5 * 3600000, value, invested: 100 })))
  const volatility = container.querySelector('[data-risk="yearly-movement"] .risk-bar-head')
  expect(volatility?.textContent).toContain('Unavailable')
  expect(volatility?.textContent).not.toMatch(/\d+\.\d+%/)
  expect(container.textContent).toContain('Daily closes are required')
})

it('shows the exact peak, latest value and rupee drop behind the current drawdown', async () => {
  await renderRisk([12000.75, 15000.5, 13400.25].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: 100 })))
  const calculation = container.querySelector('.risk-calculation')!
  expect([...calculation.querySelectorAll('dt')].map((label) => label.textContent)).toEqual(['Peak value', 'Below peak', 'Latest value'])
  expect([...calculation.querySelectorAll('dd')].map((reading) => reading.textContent)).toEqual(['₹15,000.50', '₹1,600.25', '₹13,400.25'])
  expect(calculation.querySelector('.risk-calculation-result--loss')).not.toBeNull()
  expect(calculation.closest('.risk-bar')?.querySelector('.risk-reading strong')?.textContent).toBe('10.7%')
  state.store.settings.hideValues = true
  await act(async () => root!.render(<RiskHarness />))
  expect(calculation.querySelectorAll('dd')).toHaveLength(3)
  expect([...calculation.querySelectorAll('dd')].every((element) => element.textContent === '••••••')).toBe(true)
  expect(calculation.innerHTML).not.toMatch(/₹|15000|13400|1600/)
  expect(calculation.querySelector('.risk-calculation-result--loss')).toBeNull()
})

it('labels partial historical coverage without substituting the full portfolio value', async () => {
  const positions: Position[] = ['AAA', 'BBB'].map((ticker) => ({ id: ticker, ticker, name: ticker, type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }))
  const points = [150, 120].map((value, index) => ({ at: Date.UTC(2026, 0, 1 + index), value, invested: 100 }))
  state.build.mockResolvedValueOnce({ points, coveredPositions: [positions[0]], holdingsIncluded: 1, holdingsTotal: 2 })
  await renderRisk(points, { positions })
  expect(container.querySelector('.risk-calculation > div:last-child dd')?.textContent).toBe('₹120.00')
  expect(container.querySelector('.risk-calculation-basis')?.textContent).toBe('History covers 1 of 2 holdings · 50% of priced INR value.')
})

it('replaces duplicate risk cards with peak duration and exact eligible down-session counts', async () => {
  const dates = ['21', '22', '23', '24', '25', '29', '30']
  await renderRisk([100, 100, 90, 95, 80, 60, 50].map((value, index) => ({
    at: Date.parse(`2026-09-${dates[index]}T15:30:00+05:30`), value, invested: 100,
    ...(index === 6 ? { isCurrent: true } : {}),
  })))
  const duration = container.querySelector('[data-risk="time-below-peak"]')!
  const sessions = container.querySelector('[data-risk="down-sessions"]')!
  expect(duration.querySelector('.risk-reading strong')?.textContent).toBe('8 days')
  for (const card of container.querySelectorAll('.risk-bar')) expect(card.querySelectorAll('.risk-bar-head > .risk-reading')).toHaveLength(1)
  expect([...duration.querySelectorAll('.risk-timeline dt')].map((label) => label.textContent)).toEqual(['Last peak', 'Latest reading'])
  expect([...duration.querySelectorAll('.risk-timeline time')].map((reading) => reading.textContent)).toEqual(['22 Sept 2026', '30 Sept 2026'])
  expect(sessions.querySelector('.risk-reading strong')?.textContent).toBe('2 of 4')
  expect(sessions.querySelector('.risk-observation')?.textContent).toBe('50.0%')
  expect(sessions.querySelector('.risk-session-days')?.getAttribute('aria-label')).toBe('2 lower closes and 2 higher or unchanged closes, one tile per market day')
  expect([...sessions.querySelectorAll('.risk-session-days > i')].map((tile) => tile.classList.contains('is-down'))).toEqual([false, true, false, true])
  expect(duration.querySelector('.risk-status')?.textContent).toBe('Good')
  expect(duration.querySelectorAll('.risk-wait-steps > i.is-lower')).toHaveLength(8)
  expect(duration.querySelector('.risk-wait-steps')?.getAttribute('aria-label')).toBe('8 days since the last high, shown as rising steps.')
  expect(sessions.querySelector('.risk-status')?.textContent).toBe('To watch')
  expect(container.querySelector('.risk-history-basis')?.textContent).toContain('30 Sept 2026')

  state.store.settings.hideValues = true
  await act(async () => root!.render(<RiskHarness />))
  for (const card of [duration, sessions]) {
    expect(card.querySelector('.risk-reading strong')?.textContent).toBe('••••••')
    expect(card.innerHTML).not.toMatch(/2 of 4|50\.0%|22 Sept 2026|8 days/)
  }
  expect(sessions.querySelector('.risk-session-split')).toBeNull()
  expect(duration.querySelector('.risk-wait-steps')).toBeNull()
  expect(sessions.querySelector('.risk-session-days')).toBeNull()
  expect(duration.querySelector('.risk-timeline time')).toBeNull()
  expect(duration.innerHTML).not.toMatch(/2026-09-22|2026-09-30/)
  expect(container.querySelector('.risk-history-basis')).toBeNull()
})

it('shows every check as its own block with one name, rating, reading and line, and the best and worst recent day', async () => {
  const dates = ['21', '22', '23', '24', '25']
  await renderRisk([100, 110, 99, 99, 104].map((value, index) => ({ at: Date.parse(`2026-09-${dates[index]}T15:30:00+05:30`), value, invested: 100 })))
  const cards = [...container.querySelectorAll('.risk-bar')]
  expect(cards.map((card) => card.getAttribute('data-risk'))).toEqual(['below-high', 'yearly-movement', 'time-below-peak', 'down-sessions'])
  for (const card of cards) for (const part of ['.risk-label', '.risk-status', '.risk-reading', '.risk-summary', '.risk-facts']) expect(card.querySelectorAll(part)).toHaveLength(1)
  expect([...cards[1].querySelectorAll('.risk-facts dd')].map((fact) => fact.textContent)).toEqual(['Last 4 days', '+10.00%', '−10.00%'])
})

it.each([[29, 'Good', 'lower'], [30, 'To watch', 'watch'], [90, 'High', 'high']] as const)(
  'rates %i days below peak as %s with steps ending in that band', async (days, label, status) => {
    const start = Date.parse('2026-01-05T00:00:00+05:30')
    await renderRisk([{ at: start, value: 100, invested: 100 }, { at: start + days * 86400000, value: 90, invested: 100 }])
    const card = container.querySelector('[data-risk="time-below-peak"]')!
    expect(card.classList.contains(`risk-bar--${status}`)).toBe(true)
    expect(card.querySelector('.risk-status')?.textContent).toBe(label)
    expect(card.querySelector('.risk-wait-steps > i:last-child')?.className).toBe(`is-${status}`)
    const help = card.querySelector<HTMLButtonElement>('.risk-help')!
    await act(async () => help.click())
    expect(help.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(help.getAttribute('aria-controls')!)?.textContent).toContain('Good below 30 days · To watch from 30 days · High from 90 days')
  },
)

it.each([[8, 'Good', 'lower'], [9, 'To watch', 'watch'], [11, 'High', 'high']] as const)(
  'rates %i of 20 down sessions as %s without losing the exact percentage', async (down, label, status) => {
    const points: PortfolioBackcastHistory['points'] = []
    let value = 100
    for (let at = Date.parse('2026-09-01T12:00:00+05:30'); points.length < 21; at += 86400000) {
      if (!isRegularMarketOpen(new Date(at))) continue
      if (points.length) value *= points.length <= down ? 0.99 : 1.01
      points.push({ at, value, invested: 100 })
    }
    await renderRisk(points)
    const card = container.querySelector('[data-risk="down-sessions"]')!
    expect(card.classList.contains(`risk-bar--${status}`)).toBe(true)
    expect(card.querySelector('.risk-status')?.textContent).toBe(label)
    expect(card.querySelector('.risk-reading strong')?.textContent).toBe(`${down} of 20`)
    expect(card.querySelector('.risk-observation')?.textContent).toBe(`${(down * 5).toFixed(1)}%`)
    expect(card.querySelector('.risk-session-days')?.getAttribute('aria-label')).toBe(`${down} lower closes and ${20 - down} higher or unchanged closes, one tile per market day`)
    expect(card.querySelectorAll('.risk-session-days > i.is-down')).toHaveLength(down)
  },
)
