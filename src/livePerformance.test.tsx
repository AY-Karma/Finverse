// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextPaceLevel, PACE_STEPS } from './livePace'
import { loadSettings } from './store'
import type { Position } from './types'
import { StoreProvider } from './useStore'
import * as live from './live'

const { refreshQuotes } = vi.hoisted(() => ({ refreshQuotes: vi.fn() }))
vi.mock('./marketData', () => ({ marketData: { refreshQuotes } }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); refreshQuotes.mockReset() })

const stock: Position = { id: 'tcs', ticker: 'TCS', name: 'TCS', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120,
  exchange: 'NSE', exchangeSource: 'explicit', currency: 'INR', providerSymbol: 'TCS.NS', identityVersion: 2 }

describe('adaptive live-price pacing', () => {
  it('steps to 8s then 10s while frames or responses lag, and back after two calm windows', () => {
    expect(PACE_STEPS).toEqual([5_000, 8_000, 10_000])
    let pace = nextPaceLevel(0, { busy: 0.3, responseMs: 200 }, 0)
    expect(pace.level).toBe(1)
    pace = nextPaceLevel(pace.level, { busy: 0.01, responseMs: 2_000 }, pace.calmWindows)
    expect(pace.level).toBe(2)
    pace = nextPaceLevel(pace.level, { busy: 0.6, responseMs: null }, pace.calmWindows)
    expect(pace.level).toBe(2)
    pace = nextPaceLevel(pace.level, { busy: 0.01, responseMs: 300 }, pace.calmWindows)
    expect(pace).toEqual({ level: 2, calmWindows: 1 })
    pace = nextPaceLevel(pace.level, { busy: 0.01, responseMs: 300 }, pace.calmWindows)
    expect(pace).toEqual({ level: 1, calmWindows: 0 })
  })

})

describe('background price polling', () => {
  it('streams batches on the first load and commits background polls once', async () => {
    vi.useFakeTimers()
    vi.spyOn(live, 'isMarketOpen').mockReturnValue(true)
    localStorage.setItem('finverse:settings', JSON.stringify({ ...loadSettings(), allowExternalData: true }))
    localStorage.setItem('finverse:folios', JSON.stringify([{ id: 'f', name: 'h.xlsx', importedAt: Date.now(), positions: [stock] }]))
    refreshQuotes.mockResolvedValue({ quotes: {}, updated: 1, failed: 0, skipped: 0 })
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(<StoreProvider><span /></StoreProvider>))
      await act(async () => { await vi.advanceTimersByTimeAsync(PACE_STEPS[0] * 2) })
      expect(refreshQuotes.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(typeof refreshQuotes.mock.calls[0][3]).toBe('function')
      expect(refreshQuotes.mock.calls.slice(1).every((call) => call[3] === undefined)).toBe(true)
    } finally { await act(async () => root.unmount()) }
  })
})
