// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { investmentWorkspace } from '../investmentWorkspace'
import { quoteKey } from '../valuation'
import type { Position } from '../types'
import { loadSettings } from '../store'
import { InsightsView } from './InsightsView'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const { state } = vi.hoisted(() => ({ state: {} as Record<string, unknown> }))
vi.mock('../useStore', () => ({ useStore: () => state }))
vi.mock('../useMarketIndexQuotes', () => ({ useMarketIndexQuotes: () => ({ quotes: {}, unavailable: [], loading: false }) }))
vi.mock('../portfolioBackcast', () => ({ buildPortfolioBackcast: async () => null }))

let root: Root
let container: HTMLDivElement

function panel(title: string): HTMLElement {
  const result = [...container.querySelectorAll<HTMLElement>('section')]
    .find((section) => section.querySelector('.panel-title')?.textContent === title)
  if (!result) throw new Error(`Missing panel: ${title}`)
  return result
}

afterEach(async () => {
  if (root) await act(async () => { root.unmount() })
  container?.remove()
})

describe('Insights privacy', () => {
  it('dates older-session movers and reports partial coverage without a portfolio return', async () => {
    state.settings = { ...loadSettings(), allowExternalData: true, hideValues: false }
    const positions: Position[] = ['A', 'B'].map((ticker) => (
      { id: ticker, ticker, name: ticker, type: 'stock', quantity: 1, buyPrice: 100, lastPrice: 110, invested: 100 }
    ))
    state.snapshot = investmentWorkspace.readSnapshot({
      folios: [{ id: 'f', name: 'Portfolio', importedAt: 1, positions }],
      quotes: { [quoteKey(positions[0])]: { price: 110, change: 10, changePct: 10, at: Date.parse('2026-10-01T10:00:00Z'), source: 'yahoo' } },
    })
    container = document.createElement('div')
    root = createRoot(container)
    await act(async () => { root.render(<InsightsView onRequestImport={() => {}} />) })
    const move = container.querySelector('.insights-summary-day')!
    const summary = container.querySelector('.insights-portfolio-summary')!
    expect(summary.textContent).toContain('01 Oct 2026')
    expect(summary.textContent).toContain('1 of 2 holdings')
    expect(move.textContent).toContain('Awaiting updates')
    expect(summary.textContent).toContain('Partial')
    expect(move.textContent).not.toContain('10.00%')
    expect(panel('What moved your portfolio').textContent).toContain('01 Oct 2026')
    expect(panel('What moved your portfolio').querySelectorAll('.mover')).toHaveLength(1)
    state.settings = { ...loadSettings(), allowExternalData: true, hideValues: true }
    await act(async () => { root.render(<InsightsView onRequestImport={() => {}} />) })
    expect(move.querySelector('strong')?.textContent).toBe('••••••')
    expect(move.querySelector('.up, .down')).toBeNull()
    expect(move.textContent).not.toMatch(/₹|10\.00%/)
  })

  it('removes mover identities, colours, and proportions while masked', async () => {
    const settings = { ...loadSettings(), allowExternalData: true, hideValues: false }
    state.settings = settings
    const positions: Position[] = [
      { id: 'up', ticker: 'SECRETUP', name: 'SECRETUP', type: 'stock', quantity: 10, buyPrice: 100, lastPrice: 120, invested: 1000 },
      { id: 'down', ticker: 'SECRETDOWN', name: 'SECRETDOWN', type: 'stock', quantity: 2, buyPrice: 100, lastPrice: 80, invested: 200 },
    ]
    state.snapshot = investmentWorkspace.readSnapshot({
      folios: [{ id: 'portfolio', name: 'Portfolio', importedAt: 1, positions }],
      quotes: {
        [quoteKey(positions[0])]: { price: 120, change: 5, changePct: 4, at: Date.now(), source: 'yahoo' },
        [quoteKey(positions[1])]: { price: 80, change: -3, changePct: -4, at: Date.now(), source: 'yahoo' },
      },
    })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => { root.render(<InsightsView onRequestImport={() => {}} />) })
    expect(panel('What moved your portfolio').querySelectorAll('.mover')).toHaveLength(2)

    settings.hideValues = true
    await act(async () => { root.render(<InsightsView onRequestImport={() => {}} />) })
    const movers = panel('What moved your portfolio')
    expect(movers.textContent).toContain('Values are hidden')
    expect(movers.innerHTML).not.toMatch(/SECRETUP|SECRETDOWN|Gainers|Losers/)
    expect(movers.querySelector('.mover, .up, .down, [style]')).toBeNull()
    await act(async () => {
      panel('What moved your portfolio').querySelectorAll<HTMLButtonElement>('[aria-label="Mover display"] button')[1].click()
    })
    expect(panel('What moved your portfolio').querySelector('.mover')).toBeNull()

    settings.hideValues = false
    await act(async () => { root.render(<InsightsView onRequestImport={() => {}} />) })
    expect(panel('What moved your portfolio').querySelectorAll('.mover')).toHaveLength(2)
    expect(panel('What moved your portfolio').textContent).toContain('SECRETDOWN')
    expect(panel('What moved your portfolio').querySelector('[aria-label="Mover display"] [aria-pressed="true"]')?.textContent).toContain('%')
  })
})
