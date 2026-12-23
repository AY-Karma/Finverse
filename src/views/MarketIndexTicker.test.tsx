// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MarketIndexTicker } from './MarketIndexTicker'
import type { MarketIndexSnapshot } from '../marketIndexQuotes'

const state = vi.hoisted(() => ({ hook: vi.fn(), open: true }))
vi.mock('../useMarketIndexQuotes', () => ({ useMarketIndexQuotes: state.hook }))
vi.mock('../live', async (original) => ({ ...await original<typeof import('../live')>(), isMarketOpen: () => state.open }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root, container: HTMLDivElement
let snapshot: MarketIndexSnapshot & { loading: boolean }
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-06T06:00:00Z'))
  state.open = true
  snapshot = { quotes: { '^NSEI': { price: 25_001.5, change: 101.5, pct: 0.41, at: Date.now() } }, checkedAt: Date.now(), unavailable: [], loading: false }
  state.hook.mockReset().mockImplementation(() => snapshot)
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers() })
const render = () => act(async () => root.render(<MarketIndexTicker allowed />))

describe('fixed static index strip', () => {
  it('shows only Bank Nifty and NIFTY 50 as plain labels with signed quotes', async () => {
    await render()
    expect([...container.querySelectorAll('.ticker-sym')].map((label) => label.textContent)).toEqual(['Bank Nifty', 'NIFTY 50'])
    expect(container.querySelectorAll('.ticker-item')).toHaveLength(2)
    expect(container.querySelectorAll('.ticker-val')[0].textContent).toBe('—')
    expect(container.querySelector('.ticker-status')?.textContent).toBe('Unavailable')
    expect(container.querySelectorAll('.ticker-val')[1].textContent).toBe('25,001.50')
    expect(container.querySelector('.ticker-delta')?.textContent).toBe('+101.50 (+0.41%)')
    expect(container.textContent).not.toContain('₹')
    expect(container.querySelectorAll('.ticker-item')[1].getAttribute('title')).toContain('As of 6 Nov, 11:30 am IST')
    expect(state.hook).toHaveBeenCalledWith(true, undefined)
  })

  it('keeps every index to a label, a value and one detail, whatever its state', async () => {
    const pieces = () => [...container.querySelectorAll('.ticker-item')].map((item) => [item.children.length, item.querySelector('.ticker-quote')!.children.length])
    snapshot.quotes['^NSEBANK'] = { price: 58_800, change: 315, pct: 0.54, at: Date.now() - 60 * 60_000 }
    snapshot.unavailable = ['^NSEI']
    await render()
    // A note joins the label: a line of its own would push one cell out of step with the others.
    expect([...container.querySelectorAll('.ticker-sym')].map((label) => label.textContent)).toEqual(['Bank Nifty Delayed', 'NIFTY 50 Saved'])
    expect(pieces()).toEqual([[2, 2], [2, 2]])
    snapshot.quotes = {}
    await render()
    expect(pieces()).toEqual([[2, 2], [2, 2]])
  })
})
