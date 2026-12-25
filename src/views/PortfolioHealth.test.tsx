// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { investmentWorkspace } from '../investmentWorkspace'
import type { LiveQuote, Position } from '../types'
import { PortfolioHealth } from './PortfolioHealth'

const load = vi.hoisted(() => vi.fn())
vi.mock('../healthReference', () => ({ loadHealthReference: load, getCachedHealthReference: () => null }))
vi.mock('../useMarketCapPositions', () => ({ useMarketCapPositions: (positions: Position[], quotes: Record<string, LiveQuote>) => ({ positions, quotes, loading: false }) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root
let container: HTMLDivElement
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks() })

const position: Position = { id: 'a', ticker: 'HFCL', name: 'HFCL', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100, exchange: 'NSE', providerSymbol: 'HFCL.NS', currency: 'INR', isin: 'INE548A01028', sector: 'Telecom' }
const snapshot = investmentWorkspace.readSnapshot({ folios: [{ id: 'f', name: 'F', importedAt: 0, positions: [position] }], quotes: {} })
const render = (hideValues = false) => act(async () => root.render(<PortfolioHealth snapshot={snapshot} nifty={[]} historyLoading={false} allowExternalData hideValues={hideValues} />))
const row = (id: string) => container.querySelector(`[data-check="${id}"]`)!

it('answers with one figure per check and opens to the holdings behind it', async () => {
  load.mockResolvedValue({ flags: [{ symbol: 'HFCL', isin: 'INE548A01028', label: 'Long-term surveillance, stage 2' }], earnings: { asOf: '2026-12-24', index: 20, companies: { HFCL: 15 } } })
  await render()
  expect(container.querySelector('.health-answer')!.textContent).toBe('100.0% of your money needs a look')
  expect([...container.querySelectorAll('.health-checks button > strong')].map((node) => `${node.className}:${node.textContent}`)).toEqual([':—', 'down:100.0%', 'up:None', 'down:100.0%'])
  const button = row('surveillance').querySelector('button')!
  expect(row('surveillance').querySelector<HTMLElement>('.health-bar > i')!.style.width).toBe('100%')
  expect(row('earnings').querySelector('.health-bar > i')).toBeNull()
  await act(async () => button.click())
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(row('surveillance').querySelector('dd')!.textContent).toBe('Long-term surveillance, stage 2')
})

it('keeps the other checks when NSE cannot be reached', async () => {
  load.mockRejectedValue(new Error('offline'))
  await render()
  expect(row('surveillance').querySelector('strong')!.textContent).toBe('—')
  expect(row('one-stock').querySelector('strong')!.textContent).toBe('100.0%')
})

it('shows nothing about the holdings while values are hidden', async () => {
  load.mockResolvedValue({ flags: [], earnings: null })
  await render(true)
  expect(container.querySelector('.health-checks, .health-answer')).toBeNull()
  expect(container.textContent).not.toContain('HFCL')
})
