// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SectorAllocation } from '../investmentWorkspace'
import type { LiveQuote, Position } from '../types'
import { ExposureCards, exposureFitsPair } from './ExposureCards'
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

it('pairs the cards only while both lists are short and similar in length', () => {
  expect(exposureFitsPair(8, 3)).toBe(true)
  expect(exposureFitsPair(9, 3)).toBe(false)
  expect(exposureFitsPair(2, 1)).toBe(true)
  expect(exposureFitsPair(3, 1)).toBe(true)
  expect(exposureFitsPair(8, 1)).toBe(false)
  expect(exposureFitsPair(1, 0)).toBe(false)
})

it('shows both breakdowns at once and stacks them when there are too many sectors', async () => {
  await render(sectorsOf(8))
  expect([...container.querySelectorAll('.insight-card')].map((card) => card.getAttribute('aria-label'))).toEqual(['Sectors', 'Market cap'])
  for (const tiles of container.querySelectorAll('.share-tiles')) expect(tiles.children).toHaveLength(100)
  expect(container.querySelector('.insight-cards--paired')).not.toBeNull()
  await render(sectorsOf(9))
  expect(container.querySelector('.insight-cards--paired')).toBeNull()
  expect(container.querySelectorAll('.expo-mix .share-row')).toHaveLength(9)
})

it('reads out each sector and dims the others while it is selected', async () => {
  await render([{ label: 'Energy', value: 300, weight: 75, count: 2, type: 'stock' }, { label: 'Telecom', value: 100, weight: 25, count: 1, type: 'stock' }])
  const card = container.querySelector('.insight-card')!
  expect(card.querySelector('.insight-card-reading')?.textContent).toBe('75.0%Energy')
  const row = card.querySelector<HTMLButtonElement>('.expo-row')!
  expect(row.getAttribute('aria-label')).toMatch(/^Energy 75\.0% .*2 positions ₹300$/)
  await act(async () => row.click())
  expect(row.getAttribute('aria-pressed')).toBe('true')
  expect(card.querySelectorAll('.share-tiles .is-dim')).toHaveLength(25)
  expect(card.querySelectorAll('.share-tiles .is-dim[data-group="Energy"]')).toHaveLength(0)
})
