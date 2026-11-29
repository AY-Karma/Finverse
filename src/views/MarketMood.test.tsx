// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarketMoodPayload } from '../marketMood'
import { resetMarketMoodCache } from '../useMarketMood'
import { MarketMoodSection } from './MarketMood'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mood: MarketMoodPayload = {
  score: 38, band: 'fear', asOf: '2026-11-27', fetchedAt: '2026-11-28T12:00:00Z',
  vix: { value: 16.55, change: -0.29, asOf: '2026-11-27' },
  components: [
    {
      id: 'volatility', label: 'Volatility', score: 26, asOf: '2026-11-27', reading: 'India VIX 16.55 is higher than 74% of the past year\'s closes.',
      visual: { kind: 'line', points: [{ date: '2025-11-27', close: 12 }, { date: '2026-06-01', close: 20 }, { date: '2026-11-27', close: 16.55 }] },
    },
    {
      id: 'breadth', label: 'Breadth', score: 42, asOf: '2026-11-27', reading: '42% of NSE stocks that moved closed higher over the last 2 sessions.',
      visual: { kind: 'sessions', sessions: [{ date: '2026-11-26', advances: 300, declines: 700 }, { date: '2026-11-27', advances: 540, declines: 460 }] },
    },
    { id: 'fii-futures', label: 'FII positioning', score: null, asOf: null, reading: 'NSE participant open interest is unavailable.' },
  ],
}

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  resetMarketMoodCache()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const render = (node: ReactNode) => act(async () => { root.render(node) })

describe('market mood', () => {
  it('shows the score and a card per input with the figures and chart behind it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(mood)))
    await render(<MarketMoodSection enabled />)
    expect(container.querySelector('.market-mood-reading')?.textContent).toBe('38Fear')
    const cards = [...container.querySelectorAll('.market-mood-input')]
    expect(cards.map((card) => card.querySelector('h3')?.textContent)).toEqual(['Volatility', 'Breadth', 'FII positioning'])
    expect(cards[0].querySelector('.market-mood-figure')?.textContent).toBe('16.55India VIX · 1-year range 12.00–20.00')
    expect(cards[0].querySelector('.sr-only')?.textContent).toContain('India VIX 16.55 is higher than 74%')
    expect(cards[0].querySelector('.market-mood-chart-plot svg path')).not.toBeNull()
    expect(cards[1].querySelector('.market-mood-figure strong')?.textContent).toBe('42%')
    expect([...cards[1].querySelectorAll('.market-mood-sessions > div')].map((day) => day.className)).toEqual(['is-down', 'is-up'])
    expect(cards[2].classList.contains('is-missing')).toBe(true)
    expect(cards[2].querySelector('.market-mood-input-score strong')?.textContent).toBe('—')
    expect(cards[2].querySelector('.market-mood-chart')).toBeNull()
    expect(cards[2].querySelector('.market-mood-figure--missing')?.textContent).toBe('NSE participant open interest is unavailable.')
    expect(container.querySelector('.market-mood-note')?.textContent).toContain('2 of 3 inputs')
  })

  it('offers a retry when the reading is unavailable and requests nothing while market data is paused', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(Response.json(mood))
    vi.stubGlobal('fetch', fetch)
    await render(<MarketMoodSection enabled />)
    await act(async () => container.querySelector<HTMLButtonElement>('.market-mood-empty button')!.click())
    expect(container.querySelector('.market-mood-reading strong')?.textContent).toBe('38')

    resetMarketMoodCache()
    fetch.mockClear()
    await render(<MarketMoodSection enabled={false} />)
    expect(fetch).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Market data is paused')
  })
})
