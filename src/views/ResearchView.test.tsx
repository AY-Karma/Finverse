// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSettings } from '../store'
import { PRIVATE_VALUE_MASK } from '../privacy'
import type { Position, Settings } from '../types'
import { ResearchView } from './ResearchView'
import { RESEARCH_RESELECT_EVENT } from './useResearchNavigation'

const state = vi.hoisted(() => ({ positions: [] as Position[], liveQuotes: {}, settings: {} as Settings, history: vi.fn() }))
vi.mock('../useStore', () => ({ useStore: () => state }))
vi.mock('../marketData', () => ({ marketData: { history: state.history } }))
vi.mock('./HistoryPanel', () => ({ HistoryPanel: ({ position, active }: { position: Position; active: boolean }) => <div className="history-panel" data-history-holding={position.id} data-active={String(active)} /> }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const position: Position = { id: 'one', ticker: 'TCS', name: 'Tata Consultancy Services', type: 'stock', quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 120, exchange: 'NSE' }
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/research')
  state.settings = { ...loadSettings(), allowExternalData: false }
  state.positions = [position]
  state.history.mockResolvedValue([])
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); state.history.mockReset() })
async function render(active = true) { await act(async () => root.render(<ResearchView active={active} onRequestImport={vi.fn()} />)) }
async function click(text: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)
  expect(button, text).toBeDefined()
  await act(async () => button!.click())
}

async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('research desk', () => {
  it('opens import from the empty research landing without fetching holding sources', async () => {
    state.positions = []
    state.settings.allowExternalData = true
    const onRequestImport = vi.fn()
    await act(async () => root.render(<ResearchView onRequestImport={onRequestImport} />))
    const welcome = container.querySelector('.portfolio-welcome')!
    const importButton = welcome.querySelector<HTMLButtonElement>('button')!
    await act(async () => importButton.click())
    expect(onRequestImport).toHaveBeenCalledOnce()
    expect(state.history).not.toHaveBeenCalled()
  })

  it('keeps shared history attached to the selected holding and passes activity state', async () => {
    state.positions = [position, { ...position, id: 'two', ticker: 'INFY', name: 'Infosys' }]
    await render()
    const row = container.querySelector<HTMLButtonElement>('[data-holding-id="two"]')!
    await act(async () => row.click())
    expect(container.querySelector('.history-panel')?.getAttribute('data-history-holding')).toBe('two')
    await render(false)
    expect(container.querySelector('.history-panel')?.getAttribute('data-active')).toBe('false')
  })

  it('renders a bounded list without sending holdings to third-party lookups', async () => {
    state.settings.allowExternalData = true
    state.positions = Array.from({ length: 5000 }, (_, index) => ({ ...position, id: String(index), ticker: `HOLD${index}`, name: `Holding ${String(index).padStart(4, '0')}` }))
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await render()
    expect(container.querySelectorAll('.rd-holding')).toHaveLength(50)
    await click('Show 50 more')
    expect(container.querySelectorAll('.rd-holding')).toHaveLength(100)
    expect(container.querySelector('.rd-list-head [role=status]')?.textContent).toBe('5000 holdings')
    expect(fetcher).not.toHaveBeenCalled()
    expect(state.history).not.toHaveBeenCalled()
    expect(container.querySelector('img[src^="https:"]')).toBeNull()
  })

  it('keeps missing valuations unknown and withholds incomplete portfolio weights', async () => {
    state.positions = [position, { ...position, id: 'missing', ticker: 'MISSING', name: 'A missing price', lastPrice: null }]
    await render()
    expect(container.querySelector('.rd-metrics dd')?.textContent).toBe('Unpriced')
    expect(container.querySelectorAll('.rd-metrics dd')[1].textContent).toBe('Unavailable')
    expect(container.textContent).toContain('Portfolio weight needs complete prices in one currency')
    expect(state.history).not.toHaveBeenCalled()
  })

  it('keeps portfolio amounts and identities hidden when masking is enabled', async () => {
    state.settings.hideValues = true
    await render()
    expect([...container.querySelectorAll('.rd-metrics dd')].every((metric) => metric.textContent === PRIVATE_VALUE_MASK)).toBe(true)
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.textContent).not.toMatch(/Tata Consultancy|TCS/)
    expect(container.querySelector('.rd-avatar img')).toBeNull()
    expect(container.querySelector('a[href*="TCS"], a[href*="Tata"]')).toBeNull()
    expect(container.querySelector<HTMLInputElement>('[aria-label="Search research holdings"]')?.disabled).toBe(true)
    expect(container.querySelector('.history-panel')).toBeNull()
    state.settings.hideValues = false
    await render()
    expect(container.textContent).toContain(position.name)
    expect(container.querySelector('.rd-avatar img')).not.toBeNull()
    expect(container.querySelector('.history-panel')).not.toBeNull()
  })

  it('hides an open Sources dossier when masking changes', async () => {
    state.settings.allowExternalData = true
    await render()
    await click('Sources')
    expect(container.querySelector('.rd-source')).not.toBeNull()
    state.settings.hideValues = true
    await render()
    expect(container.textContent).not.toMatch(/Tata Consultancy|TCS/)
    expect(container.querySelector('.rd-source, .rd-avatar img')).toBeNull()
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Sources')
    state.settings.hideValues = false
    await render()
    expect(container.querySelector('.rd-source')).not.toBeNull()
    expect(container.textContent).toContain(position.name)
  })

  it('restores selection and section from browser navigation, including removed holdings', async () => {
    await render()
    await act(async () => {
      window.history.replaceState({}, '', '/app/research?holding=one&tab=notes')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(container.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Sources')
    await act(async () => {
      window.history.replaceState({}, '', '/app/research?holding=removed')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(container.textContent).toContain('Holding no longer available')
    await click('Return to holdings')
    expect(window.location.search).toBe('')
  })

  it('keeps the open holding and the typed text while searching', async () => {
    state.positions = [position, { ...position, id: 'two', ticker: 'INFY', name: 'Infosys' }]
    window.history.replaceState({}, '', '/app/research?holding=one')
    await render()
    const input = container.querySelector<HTMLInputElement>('[aria-label="Search research holdings"]')!
    input.focus()
    for (const text of ['t', 'ta', 'infy']) await type(input, text)
    expect(input.value).toBe('infy')
    expect(document.activeElement).toBe(input)
    expect(container.querySelector('.rd-dossier h2')?.textContent).toBe(position.name)
    expect([...container.querySelectorAll('.rd-holding')].map((row) => row.getAttribute('data-holding-id'))).toEqual(['two'])
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(container.querySelector('.rd-dossier h2')?.textContent).toBe('Infosys')
  })

  it('keeps its first holding while sorting when drawn before the import, and picks it only once opened', async () => {
    const second = { ...position, id: 'two', ticker: 'ZEN', name: 'Zen', quantity: 90 }
    const open = () => container.querySelector('.history-panel')?.getAttribute('data-history-holding')
    state.positions = []
    await render(false)
    state.positions = [second]
    await render(false)
    // Added while hidden, and first by name.
    state.positions = [second, position]
    await render()
    expect(open()).toBe('one')
    window.history.replaceState({}, '', '/app/research?sort=value')
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')))
    expect(container.querySelector('[data-holding-id]')?.getAttribute('data-holding-id')).toBe('two')
    expect(open()).toBe('one')
  })

  it('starts a filtered list from its top', async () => {
    state.positions = [position, { ...position, id: 'two', ticker: 'INFY', name: 'Infosys' }, { ...position, id: 'fund', ticker: 'FUND', name: 'Index Fund', type: 'mutual-fund' }]
    await render()
    const list = container.querySelector('.rd-holding-list')!
    list.scrollTop = 300
    await click('Stocks')
    expect(list.scrollTop).toBe(0)
  })

  it('ignores unknown filters in a link and shows the row of an open holding past the first page', async () => {
    state.positions = Array.from({ length: 80 }, (_, index) => ({ ...position, id: String(index), ticker: `HOLD${index}`, name: `Holding ${String(index).padStart(2, '0')}` }))
    window.history.replaceState({}, '', '/app/research?asset=crypto&group=Nowhere&holding=70')
    await render()
    expect(container.querySelector('.rd-list-empty')).toBeNull()
    expect(container.querySelector('[data-holding-id="70"]')?.getAttribute('aria-current')).toBe('true')
  })

  it('dates an imported price and keeps a zero return neutral', async () => {
    state.positions = [{ ...position, lastPrice: 100, priceAsOf: '2026-11-01' }]
    await render()
    expect(container.querySelector('.rd-price small')?.textContent).toBe('From your import · 1 Nov 2026')
    const gain = container.querySelectorAll('.rd-metrics dd')[1]
    expect(gain.textContent).toBe('₹0.00 0.00%')
    expect(gain.className).toBe('')
  })

  it('opens nothing on a phone until a holding is chosen, and tapping Research again returns to the list', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    vi.stubGlobal('scrollTo', vi.fn())
    await render()
    expect(container.querySelector('.rd-dossier, .rd-holding[aria-current]')).toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.rd-holding')!.click())
    expect(container.querySelector('.rd-dossier h2')?.textContent).toBe(position.name)
    expect(container.querySelector('.rd-list-panel')).toBeNull()
    window.history.replaceState({}, '', window.location.href)
    let handled = false
    await act(async () => { handled = !window.dispatchEvent(new CustomEvent(RESEARCH_RESELECT_EVENT, { cancelable: true })) })
    expect(handled).toBe(true)
    expect(container.querySelector('.rd-list-panel')).not.toBeNull()
    expect(container.querySelector('.rd-dossier')).toBeNull()
  })

  it('does not let a hidden search reveal how many holdings match', async () => {
    state.positions = [position, { ...position, id: 'two', ticker: 'INFY', name: 'Infosys' }]
    window.history.replaceState({}, '', '/app/research?q=infosys')
    state.settings.hideValues = true
    await render()
    expect(container.querySelectorAll('.rd-holding')).toHaveLength(2)
  })
})
