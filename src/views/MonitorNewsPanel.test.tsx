// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadMarketFeed, NEWS_REFRESH_MS, type LoadedMarketFeed, type NewsItem } from '../marketNews'
import { holdingIdentity } from '../monitor'
import { emptyMonitorReadingState, newsReadingKey, updateArticleReading } from '../monitorReading'
import type { Position } from '../types'
import type { useStore } from '../useStore'
import { MonitorNewsPanel } from './MonitorNewsPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore> }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('../marketNews', async (importOriginal) => ({
  ...await importOriginal<typeof import('../marketNews')>(),
  loadMarketFeed: vi.fn(),
}))

const loadFeed = vi.mocked(loadMarketFeed)
let root: Root | undefined
let container: HTMLDivElement
let savedReading = emptyMonitorReadingState()
let saveSucceeds = true
type RenderProps = { initialQuery?: string; selectedIdentity?: string; selectedRevision?: number; refreshRevision?: number; readOnly?: boolean; onOpenHolding?: (identity: string) => void }

function TestPanel(props: RenderProps) {
  const [reading, setReading] = useState(savedReading)
  return <MonitorNewsPanel {...props} reading={reading} onReadingChange={(next) => {
    if (!saveSucceeds) return false
    savedReading = next
    setReading(next)
    return true
  }} />
}

function position(ticker: string, name: string, type: Position['type'] = 'stock'): Position {
  return { id: ticker, ticker, name, type, quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }
}

function story(id: string, matches: string[], origin: NewsItem['origin'] = 'wire'): NewsItem {
  return { id, title: `Headline ${id}`, matches, origin, source: 'Publisher', sourceUrl: `https://example.com/${id}`, publishedAt: 1000 }
}

function feed(items: NewsItem[]): LoadedMarketFeed {
  return { items, issues: [], fetchedAt: 1000 }
}

async function renderPanel(props: RenderProps = {}) {
  if (!root) {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  }
  await act(async () => { root!.render(<TestPanel {...props} />) })
}

async function clickButton(name: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === name || item.textContent === name)
  expect(button, `Button ${name}`).toBeDefined()
  await act(async () => { button!.click() })
}

function newsIdentity(ticker: string) {
  return holdingIdentity(state.store.positions.find((holding) => holding.ticker === ticker)!)
}

beforeEach(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  savedReading = emptyMonitorReadingState()
  saveSucceeds = true
  loadFeed.mockReset()
  state.store = {
    positions: [position('HDFCBANK', 'HDFC Bank Ltd'), position('TCS', 'Tata Consultancy Services Ltd'), position('FUND', 'Small Cap Fund', 'mutual-fund')],
    settings: { allowExternalData: true },
  } as unknown as ReturnType<typeof useStore>
  loadFeed.mockResolvedValue(feed([story('holding', ['HDFCBANK', 'TCS']), story('market', [])]))
})

afterEach(async () => {
  if (root) await act(async () => { root!.unmount() })
  root = undefined
  container?.remove()
  vi.useRealTimers()
})

describe('portfolio news', () => {
  it('keeps the search open when pressing Submit moves focus to its nearest focusable parent, as in Safari', async () => {
    await renderPanel()
    container.tabIndex = -1
    const toggle = container.querySelector<HTMLButtonElement>('.mn-search-control > button')!
    await act(async () => toggle.click())
    const submit = container.querySelector<HTMLButtonElement>('.mn-search-submit')!
    await act(async () => { container.querySelector('.mn-search input')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: submit.parentElement!.closest('[tabindex]') })) })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('persists dismissal across remounts and supports Undo without extra news requests', async () => {
    await renderPanel()
    await clickButton('Dismiss Headline holding')
    expect(container.querySelector('.mn-stories')?.textContent).not.toContain('Headline holding')
    expect(savedReading.articles.find((article) => article.key === newsReadingKey(story('holding', [])))?.dismissedAt).toEqual(expect.any(Number))
    expect(loadFeed).toHaveBeenCalledTimes(1)
    await act(async () => root!.unmount())
    root = undefined
    container.remove()
    await renderPanel()
    expect(container.querySelector('.mn-stories')?.textContent).not.toContain('Headline holding')
    expect(loadFeed).toHaveBeenCalledTimes(2)
    await clickButton('Undo')
    expect(container.querySelector('.mn-stories')?.textContent).toContain('Headline holding')
    expect(savedReading.articles.find((article) => article.key === newsReadingKey(story('holding', [])))?.dismissedAt).toBeUndefined()
    expect(loadFeed).toHaveBeenCalledTimes(2)
  })

  it('remembers opened and saved stories across leaving the page, including their snapshots', async () => {
    await renderPanel()
    await clickButton('Mark read: Headline holding')
    await clickButton('Save: Headline holding')
    expect(savedReading.articles.find((article) => article.key === newsReadingKey(story('holding', [])))).toMatchObject({ openedAt: expect.any(Number), savedAt: expect.any(Number) })
    await act(async () => { root!.unmount() })
    root = undefined
    container.remove()
    loadFeed.mockResolvedValue(feed([story('new-only', [])]))
    await renderPanel()
    await clickButton('Saved 1')
    expect(container.querySelector('.mn-saved')?.textContent).toContain('Headline holding')
    expect(container.querySelector('.mn-saved .mn-story--opened')).not.toBeNull()
  })

  it('puts headlines that mention a holding above the rest of the wire, and reloads when the page is refreshed', async () => {
    await renderPanel()
    expect(container.querySelector('.mn-more')).toBeNull()
    await clickButton('Holdings 1')
    expect([...container.querySelectorAll('.mn-story-title')].map((title) => title.textContent)).toEqual(['Headline holding', 'Headline market'])
    expect(container.querySelector('.mn-more')?.textContent).toContain('Headline market')
    expect(container.querySelector('.mn-more')?.textContent).not.toContain('Headline holding')
    await clickButton('Dismiss Headline holding')
    expect(container.querySelector('.mn-empty')?.textContent).toBe('No current headlines mention your holdings.')
    await clickButton('All')
    expect([...container.querySelectorAll('.mn-story-title')].map((title) => title.textContent)).toEqual(['Headline market'])
    await renderPanel({ refreshRevision: 1 })
    expect(loadFeed).toHaveBeenCalledTimes(2)
    expect(loadFeed.mock.lastCall?.[1]?.forceRefresh).toBe(true)
  })

  it('follows a search or the saved list with other headlines, never repeating one', async () => {
    loadFeed.mockResolvedValue(feed([story('found', [], 'search'), story('wire', [])]))
    await renderPanel({ initialQuery: 'steel' })
    const titles = () => [...container.querySelectorAll('.mn-story-title')].map((title) => title.textContent)
    expect(titles()).toEqual(['Headline found', 'Headline wire'])
    expect(container.querySelector('.mn-more')?.textContent).not.toContain('Headline found')
    await clickButton('Save: Headline wire')
    await clickButton('Back to wire')
    await clickButton('Saved 1')
    expect(titles()).toEqual(['Headline wire', 'Headline found'])
    expect(container.querySelector('.mn-more')?.textContent).not.toContain('Headline wire')
  })

  it('refreshes at five minutes, pauses while hidden and catches up once without clearing stories', async () => {
    vi.useFakeTimers()
    await renderPanel()
    await act(async () => { await vi.advanceTimersByTimeAsync(NEWS_REFRESH_MS - 1) })
    expect(loadFeed).toHaveBeenCalledOnce()
    loadFeed.mockResolvedValueOnce(feed([{ ...story('new', []), publishedAt: 2000 }]))
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(loadFeed).toHaveBeenCalledTimes(2)
    expect(container.querySelectorAll('.mn-stories article')).toHaveLength(3)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(NEWS_REFRESH_MS * 3)
    })
    expect(loadFeed).toHaveBeenCalledTimes(2)
    let resolve!: (feed: LoadedMarketFeed) => void
    loadFeed.mockImplementationOnce(() => new Promise((finish) => { resolve = finish }))
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expect(loadFeed).toHaveBeenCalledTimes(3)
    expect(container.querySelectorAll('.mn-stories article')).toHaveLength(3)
    await act(async () => { await vi.advanceTimersByTimeAsync(NEWS_REFRESH_MS * 2) })
    expect(loadFeed).toHaveBeenCalledTimes(3)
    await act(async () => { resolve({ items: [], issues: [{ source: 'Publisher', message: 'Unavailable' }], fetchedAt: 0 }) })
    expect(container.querySelectorAll('.mn-stories article')).toHaveLength(3)
    expect(container.querySelector('.mn-issues')?.textContent).toContain('Showing available headlines')
  })

  it('keeps persisted company context hidden while masked', async () => {
    savedReading = updateArticleReading(emptyMonitorReadingState(), story('private-holding', ['HDFCBANK']), { savedAt: 1 })
    savedReading.follows = [{ id: 'follow', query: 'HDFC Bank Ltd', region: 'IN' }]
    state.store.settings.hideValues = true
    await renderPanel()
    expect(container.querySelector('.mn-following, .mn-saved')).toBeNull()
    expect(container.textContent).not.toContain('private-holding')
    expect(container.textContent).not.toContain('HDFC Bank')
    expect(loadFeed.mock.lastCall?.[0]).toEqual([])
  })

  it('does not claim success when saving is unavailable and disables preference changes in read-only mode', async () => {
    await renderPanel()
    saveSucceeds = false
    await clickButton('Save: Headline holding')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be saved')
    expect(savedReading.articles.some((article) => article.savedAt)).toBe(false)
    await renderPanel({ readOnly: true })
    expect([...container.querySelectorAll<HTMLButtonElement>('.mn-story-actions button')].every((button) => button.disabled)).toBe(true)
  })

  it('keeps the general wire available while masked without sending portfolio context', async () => {
    state.store.settings.hideValues = true
    await renderPanel({ initialQuery: 'HDFC Bank Ltd', selectedIdentity: newsIdentity('HDFCBANK'), selectedRevision: 1 })
    expect(loadFeed.mock.lastCall?.[0]).toEqual([])
    expect(loadFeed.mock.lastCall?.[1]?.query).toBe('')
    expect(container.querySelectorAll('article')).toHaveLength(2)
    expect(container.querySelector('.mn-holding-search')).toBeNull()
    expect(container.textContent).not.toMatch(/HDFCBANK|HDFC Bank|TCS|Tata Consultancy/)
    expect(container.querySelector('.mn-story-tag')).toBeNull()
  })

  it('clears company searches and aborts pending requests immediately when masking changes', async () => {
    await renderPanel({ initialQuery: 'HDFC Bank Ltd' })
    const signal = loadFeed.mock.lastCall![1]!.signal!
    state.store.settings.hideValues = true
    await renderPanel({ initialQuery: 'HDFC Bank Ltd' })
    expect(signal.aborted).toBe(true)
    expect(container.textContent).not.toContain('HDFC Bank')
    expect(container.querySelector('.mn-query')).toBeNull()
    expect(loadFeed.mock.lastCall?.[0]).toEqual([])
    expect(loadFeed.mock.lastCall?.[1]?.query).toBe('')
  })

  it('accepts activity selections without repeating searches after quote-only store updates', async () => {
    await renderPanel({ selectedIdentity: newsIdentity('HDFCBANK') })
    expect(loadFeed).toHaveBeenCalledTimes(1)
    expect(loadFeed.mock.calls[0][1]?.query).toBe('HDFC Bank Ltd')

    state.store.positions = state.store.positions.map((holding) => ({ ...holding, lastPrice: 120 }))
    await renderPanel({ selectedIdentity: newsIdentity('HDFCBANK') })
    expect(loadFeed).toHaveBeenCalledTimes(1)

    await renderPanel({ selectedIdentity: newsIdentity('TCS') })
    expect(loadFeed).toHaveBeenCalledTimes(2)
    expect(loadFeed.mock.calls[1][1]?.query).toBe('Tata Consultancy Services Ltd')
    await renderPanel({ selectedIdentity: newsIdentity('FUND') })
    expect(loadFeed).toHaveBeenCalledTimes(2)
  })

  it('respects external data settings without showing company controls', async () => {
    state.store.settings.allowExternalData = false
    await renderPanel()
    expect(container.querySelector('.mn-search, .mn-holding-search')).toBeNull()
    expect(container.textContent).toContain('Market data paused')
    expect(loadFeed).not.toHaveBeenCalled()
  })

  it('waits for imported holdings before loading news, then clears the feed when they are removed', async () => {
    const positions = state.store.positions
    state.store.positions = []
    await renderPanel()
    expect(loadFeed).not.toHaveBeenCalled()
    expect(container.querySelector('.mn-panel')).toBeNull()
    state.store.positions = positions
    await renderPanel()
    expect(loadFeed).toHaveBeenCalledOnce()
    expect(container.querySelectorAll('article')).toHaveLength(2)
    state.store.positions = []
    await renderPanel()
    expect(container.querySelector('.mn-panel')).toBeNull()
    expect(loadFeed.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(loadFeed).toHaveBeenCalledOnce()
  })

  it('shows available partial results with source failures and missing publication times', async () => {
    loadFeed.mockImplementation(async (_positions, options) => {
      const partial = { items: [{ ...story('partial', []), publishedAt: undefined }], issues: [{ source: 'Publisher B', message: 'Unavailable' }], fetchedAt: 1000 }
      options?.onPartial?.(partial)
      return partial
    })
    await renderPanel()
    expect(container.querySelectorAll('article')).toHaveLength(1)
    expect(container.querySelector('.mn-story-meta')?.textContent).toContain('Time unavailable')
    expect(container.querySelector('.mn-issues')?.textContent).toContain('Publisher B: Unavailable')
  })

  it('aborts previous queries and prevents their late headlines from replacing current results', async () => {
    const pending: ((next: LoadedMarketFeed) => void)[] = []
    loadFeed.mockImplementation(() => new Promise((resolve) => { pending.push(resolve) }))
    await renderPanel()
    const firstSignal = loadFeed.mock.calls[0][1]?.signal
    expect(container.querySelector('[aria-label="Loading market news"]')).not.toBeNull()
    await renderPanel({ selectedIdentity: newsIdentity('TCS') })
    expect(firstSignal?.aborted).toBe(true)

    await act(async () => { pending[1](feed([story('current', ['TCS'], 'search')])) })
    await act(async () => { pending[0](feed([story('stale', ['HDFCBANK'])])) })
    expect(container.querySelector('.mn-story-title')?.textContent).toContain('Headline current')
    expect(container.textContent).not.toContain('Headline stale')
  })

  it('shows a useful failure and allows a refresh', async () => {
    loadFeed.mockRejectedValueOnce(new Error('Network unavailable'))
    await renderPanel()
    expect(container.querySelector('.mn-issues')?.textContent).toContain('News could not be loaded. Try again later.')
    await clickButton('Refresh market news')
    expect(loadFeed).toHaveBeenCalledTimes(2)
    expect(container.querySelector('.mn-story-title')?.textContent).toContain('Headline holding')
  })
})
