// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarketMoodPayload } from '../marketMood'
import { resetMarketMoodCache } from '../useMarketMood'
import { MarketMoodLine, MarketMoodPanel } from './MarketMood'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mood: MarketMoodPayload = {
  score: 38, band: 'fear', asOf: '2026-11-27', fetchedAt: '2026-11-28T12:00:00Z',
  vix: { value: 16.55, change: -0.29, asOf: '2026-11-27' },
  components: [
    { id: 'volatility', label: 'Volatility', score: 26, asOf: '2026-11-27', reading: 'India VIX 16.55 is higher than 74% of the past year\'s closes.' },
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

const render = (node: React.ReactNode) => act(async () => { root.render(node) })

describe('market mood', () => {
  it('shows the score, band and India VIX on Overview and opens Insights', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(mood)))
    const onOpen = vi.fn()
    await render(<MarketMoodLine enabled onOpen={onOpen} />)
    const line = container.querySelector<HTMLButtonElement>('.market-mood-line')!
    expect(line.textContent).toContain('38 · Fear')
    expect(line.textContent).toContain('VIX 16.55')
    await act(async () => line.click())
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('lists every input in Insights and marks a missing one instead of estimating it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(mood)))
    await render(<MarketMoodPanel enabled />)
    expect(container.querySelector('.market-mood-reading')?.textContent).toBe('38Fear')
    const inputs = [...container.querySelectorAll('.market-mood-inputs li')].map((item) => item.querySelector('div')?.textContent)
    expect(inputs).toEqual(['Volatility26', 'FII positioning—'])
    expect(container.querySelector('.market-mood-note')?.textContent).toContain('1 of 2 inputs')
  })

  it('offers a retry when the reading is unavailable and requests nothing while market data is paused', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(Response.json(mood))
    vi.stubGlobal('fetch', fetch)
    await render(<MarketMoodPanel enabled />)
    const retry = container.querySelector<HTMLButtonElement>('.market-mood-empty button')!
    await act(async () => retry.click())
    expect(container.querySelector('.market-mood-reading strong')?.textContent).toBe('38')

    resetMarketMoodCache()
    fetch.mockClear()
    await render(<MarketMoodLine enabled={false} onOpen={vi.fn()} />)
    expect(fetch).not.toHaveBeenCalled()
    expect(container.querySelector('.market-mood-line')).toBeNull()
  })
})
