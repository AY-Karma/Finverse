// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SectorAllocation } from '../investmentWorkspace'
import type { LiveQuote, Position } from '../types'
import { ExposureCards } from './ExposureCards'
import { shareTiles } from './ShareBreakdown'

vi.mock('../marketCapReference', () => ({ loadMarketCapReference: vi.fn(), getCachedMarketCapReference: vi.fn(() => null) }))
vi.mock('../useMarketCapPositions', () => ({ useMarketCapPositions: (positions: Position[], quotes: Record<string, LiveQuote>) => ({ positions, quotes, loading: false }) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root
let container: HTMLDivElement
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

const position = (id: string, type: Position['type']): Position => ({ id, ticker: id, name: id, type, quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 })
const sectorsOf = (count: number): SectorAllocation[] => Array.from({ length: count }, (_, index) => ({ label: `Sector ${index + 1}`, value: 100, weight: 100 / count, count: 1, type: 'stock' }))
/** A stock without a classification and a fund: two market-cap groups. */
async function render(sectors: SectorAllocation[]) {
  await act(async () => root.render(<ExposureCards sectors={sectors} positions={[position('A', 'stock'), position('B', 'mutual-fund')]} quotes={{}} allowExternalData={false} formatValue={(value) => `₹${value}`} />))
}

it('always fills one hundred tiles, giving spare ones to the largest remainders', () => {
  expect(shareTiles([1, 1, 1])).toEqual([34, 33, 33])
  expect(shareTiles([26.9, 20.1, 15.4, 14.6, 11, 8, 4])).toEqual([27, 20, 15, 15, 11, 8, 4])
  for (let count = 1; count <= 10; count += 1) {
    expect(shareTiles(Array.from({ length: count }, (_, index) => (index + 1) ** 1.7)).reduce((sum, tiles) => sum + tiles, 0)).toBe(100)
  }
  expect(shareTiles([0, 0])).toEqual([0, 0])
})

it('holds sectors and market cap on one card and slides between them', async () => {
  await render(sectorsOf(10))
  const slide = (label: string) => container.querySelector(`.insight-slide[aria-label="${label}"]`)!
  const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.slide-switch button')].find((node) => node.textContent === label)!
  for (const tiles of container.querySelectorAll('.share-tiles')) expect(tiles.children).toHaveLength(100)
  expect(container.querySelectorAll('.expo-mix .share-row')).toHaveLength(10)
  expect(button('Sectors').getAttribute('aria-pressed')).toBe('true')
  expect([slide('Sectors').hasAttribute('inert'), slide('Market cap').hasAttribute('inert')]).toEqual([false, true])
  await act(async () => button('Market cap').click())
  expect(button('Market cap').getAttribute('aria-pressed')).toBe('true')
  expect([slide('Sectors').hasAttribute('inert'), slide('Market cap').hasAttribute('inert')]).toEqual([true, false])
  expect(slide('Market cap').querySelectorAll('.market-cap-band')).toHaveLength(2)
})

it('follows a sideways swipe but not a scroll', async () => {
  await render(sectorsOf(3))
  const view = container.querySelector('.insight-slides-view')!
  const pressed = () => container.querySelector('.slide-switch [aria-pressed="true"]')?.textContent
  const swipe = (x: number, y: number) => act(async () => {
    const touch = (clientX: number, clientY: number) => ({ clientX, clientY })
    view.dispatchEvent(Object.assign(new Event('touchstart', { bubbles: true }), { touches: [touch(200, 200)] }))
    view.dispatchEvent(Object.assign(new Event('touchend', { bubbles: true }), { touches: [], changedTouches: [touch(200 + x, 200 + y)] }))
  })
  await swipe(-60, 120)
  expect(pressed()).toBe('Sectors')
  await swipe(-90, 10)
  expect(pressed()).toBe('Market cap')
  await swipe(-90, 10)
  expect(pressed()).toBe('Market cap')
  await swipe(90, 10)
  expect(pressed()).toBe('Sectors')
})

it('reads out each sector and dims the others while it is selected', async () => {
  await render([{ label: 'Energy', value: 300, weight: 75, count: 2, type: 'stock' }, { label: 'Telecom', value: 100, weight: 25, count: 1, type: 'stock' }])
  const card = container.querySelector('.insight-slide')!
  expect(card.querySelector('.insight-reading-line')?.textContent).toBe('75.0%Energy')
  const row = card.querySelector<HTMLButtonElement>('.expo-row')!
  expect(row.getAttribute('aria-label')).toMatch(/^Energy 75\.0% .*2 positions ₹300$/)
  await act(async () => row.click())
  expect(row.getAttribute('aria-pressed')).toBe('true')
  expect(card.querySelectorAll('.share-tiles .is-dim')).toHaveLength(25)
  expect(card.querySelectorAll('.share-tiles .is-dim[data-group="Energy"]')).toHaveLength(0)
})
