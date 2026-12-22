// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { calculateHoldingMarketMoves, type HoldingPriceHistories } from '../holdingMarketMoves'
import type { Position } from '../types'
import { quoteKey } from '../valuation'
import { HoldingMarketMoveResults, HoldingMarketMoves } from './HoldingMarketMoves'
import { marketData } from '../marketData'

vi.mock('./SegmentBar', () => ({ SegmentBar: () => <span data-contribution-bar /> }))
vi.mock('../marketData', () => ({ marketData: { history: vi.fn() } }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined
let container: HTMLDivElement

function resultFor(items: { name: string; quantity?: number; priceChange: number }[]) {
  const positions: Position[] = items.map((item, index) => ({
    id: String(index), ticker: item.name, name: item.name, type: 'stock', quantity: item.quantity ?? 1,
    buyPrice: 100, invested: 100 * (item.quantity ?? 1), lastPrice: 100,
  }))
  const histories: HoldingPriceHistories = Object.fromEntries(positions.map((position, index) => [quoteKey(position), [
    { date: '2026-10-28', close: 100 }, { date: '2026-11-04', close: 100 + items[index].priceChange },
  ]]))
  return calculateHoldingMarketMoves(positions, {}, histories, '2026-10-29', '2026-11-04')
}

async function render(result: ReturnType<typeof resultFor>, compact = true) {
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root!.render(<HoldingMarketMoveResults result={result} from="2026-10-29" compact={compact} />))
}

async function toggleDetails() {
  await act(async () => {
    const details = container.querySelector<HTMLDetailsElement>('.holding-move-details')!
    const toggled = new Promise((resolve) => details.addEventListener('toggle', resolve, { once: true }))
    details.querySelector('summary')!.click()
    await toggled
  })
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  vi.restoreAllMocks()
})

it('retains successful period prices when retrying missing holdings fails for an already loaded holding', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-04T12:00:00Z'))
  const positions: Position[] = ['LOADED', 'MISSING'].map((ticker) => ({
    id: ticker, ticker, name: ticker, type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100,
  }))
  const prices = [{ date: '2026-10-30', close: 100 }, { date: '2026-11-04', close: 110 }]
  vi.mocked(marketData.history).mockResolvedValueOnce(prices).mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(prices)
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root!.render(<HoldingMarketMoves positions={positions} quotes={{}} allowExternalData range="month" customFrom="" />))
  expect(container.textContent).toContain('1 of 2 holdings covered')
  await act(async () => container.querySelector<HTMLButtonElement>('.benchmark-retry')!.click())
  expect(container.textContent).toContain('2 of 2 holdings covered')
  expect(container.querySelector('.holding-move-summary strong')?.textContent).toBe('+₹20.00')
})

it('ranks the five largest quantity-weighted impacts and reconciles the remainder', async () => {
  const result = resultFor([
    { name: 'MANY', quantity: 100, priceChange: 2 }, { name: 'FALL', quantity: 10, priceChange: -15 },
    { name: 'PRICE', priceChange: 40 }, { name: 'FOUR', priceChange: -30 }, { name: 'FIVE', priceChange: 20 },
    { name: 'REST', priceChange: 10 }, { name: 'SMALL', priceChange: -5 }, { name: 'FLAT', priceChange: 0 },
  ])
  const originalOrder = result.rows.map((row) => row.key)
  await render(result)
  const rows = [...container.querySelectorAll('.holding-move-ranked-row')]
  expect(rows.map((row) => row.querySelector('.holding-move-name')?.textContent)).toEqual(['MANY', 'FALL', 'PRICE', 'FOUR', 'FIVE'])
  expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['+₹200.00', '−₹150.00', '+₹40.00', '−₹30.00', '+₹20.00'])
  expect(container.querySelector('.holding-move-remainder')?.textContent).toBe('Other holdings 2+₹5.00')
  expect(result.totalChange).toBe(85)
  expect(result.rows.slice(0, 5).reduce((sum, row) => sum + row.change, 0) + 5).toBe(result.totalChange)
  expect(result.rows.map((row) => row.key)).toEqual(originalOrder)
  expect(container.querySelector('.holding-move-summary')).toBeNull()
  expect(container.textContent).not.toMatch(/holdings covered|Since/)

  const disclosure = container.querySelector<HTMLDetailsElement>('.holding-move-details')!
  expect(disclosure.open).toBe(false)
  expect(disclosure.querySelector('table')).toBeNull()
  await toggleDetails()
  expect(disclosure.open).toBe(true)
  expect(container.querySelectorAll('tbody tr')).toHaveLength(8)
  expect(container.querySelector('tbody')?.textContent).toContain('FLAT+0.00%₹0.00')
  expect([...container.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual(['Holding', 'Price change', 'Impact'])
  expect(container.textContent).not.toMatch(/2026-10-28|2026-10-29|2026-11-04/)
})

it('splits the full view into the five biggest gains and falls on one scale', async () => {
  await render(resultFor([
    { name: 'MANY', quantity: 100, priceChange: 2 }, { name: 'FALL', quantity: 10, priceChange: -15 },
    { name: 'A', priceChange: 40 }, { name: 'B', priceChange: 30 }, { name: 'C', priceChange: 20 }, { name: 'D', priceChange: 10 }, { name: 'E', priceChange: 5 },
    { name: 'FLAT', priceChange: 0 },
  ]), false)
  const names = (label: string) => [...container.querySelectorAll(`[aria-label="${label}"] .mover-name`)].map((node) => node.textContent)
  expect(names('Gainers')).toEqual(['MANY', 'A', 'B', 'C', 'D'])
  expect(names('Losers')).toEqual(['FALL'])
  const fall = container.querySelector<HTMLElement>('[aria-label="Losers"] .mover')!
  expect(fall.style.getPropertyValue('--size')).toBe('75%')
  expect(fall.querySelector('.mover-value')?.textContent).toBe('−₹150.00−15.00%')
  expect(container.querySelector('.holding-move-summary strong')?.textContent).toBe('+₹155.00')
  expect(container.textContent).toContain('8 of 8 holdings covered')
  await act(async () => container.querySelectorAll<HTMLButtonElement>('.slide-switch button')[2].click())
  const all = container.querySelector('.insight-slide:not([inert])')!
  expect(all.getAttribute('aria-label')).toBe('All')
  expect(all.querySelectorAll('tbody tr')).toHaveLength(8)
})

it('says so when no holding rose or fell over the period', async () => {
  await render(resultFor([{ name: 'FLAT', priceChange: 0 }]), false)
  expect(container.querySelector('.mover')).toBeNull()
  expect(container.textContent).toContain('No rise or fall over this period.')
})
