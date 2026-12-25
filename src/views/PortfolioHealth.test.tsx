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
const cells = () => [...container.querySelectorAll('tbody tr:first-child > td:not(.health-arrow)')].map((node) => `${node.className}:${node.textContent}`)

it('lists a holding with its figures, only the problems in red, and opens to the reasons', async () => {
  load.mockResolvedValue({ flags: [{ symbol: 'HFCL', isin: 'INE548A01028', label: 'Long-term surveillance, stage 2' }], earnings: { asOf: '2026-12-24', index: 20, companies: { HFCL: 15 } } })
  await render()
  expect(container.querySelector('.health-answer')!.textContent).toBe('100.0% of your money needs a look')
  // P/E is fine, so it has no column of its own.
  expect([...container.querySelectorAll('thead th')].map((node) => node.textContent)).toEqual(['Holding', 'Share'])
  expect(cells()).toEqual(['down:100.0%'])
  expect(container.querySelector('.health-clear')!.textContent).toContain('No very high P/E')
  expect(container.querySelector('tbody th small.down')!.textContent).toBe('On NSE’s watch list')
  const button = container.querySelector<HTMLButtonElement>('tbody button')!
  await act(async () => button.click())
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(container.querySelector('.health-reasons')!.textContent).toContain('Long-term surveillance, stage 2')
  await act(async () => button.click())
  expect(container.querySelector('.health-reasons')).toBeNull()
})

it('keeps the other checks when NSE cannot be reached', async () => {
  load.mockRejectedValue(new Error('offline'))
  await render()
  expect(cells()).toEqual(['down:100.0%'])
  expect(container.querySelector('.health-clear')!.textContent).toContain('No NSE list check')
})

it('shows nothing about the holdings while values are hidden', async () => {
  load.mockResolvedValue({ flags: [], earnings: null })
  await render(true)
  expect(container.querySelector('.health-holdings, .health-answer')).toBeNull()
  expect(container.textContent).not.toContain('HFCL')
})
