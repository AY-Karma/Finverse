// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { livePace } from './livePace'
import { useMarketIndexQuotes } from './useMarketIndexQuotes'

const state = vi.hoisted(() => ({ open: true, load: vi.fn(), empty: { quotes: {}, checkedAt: 0, unavailable: [] } }))
vi.mock('./live', () => ({ isMarketOpen: () => state.open, CLOSED_QUOTE_RECHECK_MS: 24 * 60 * 60_000 }))
vi.mock('./marketIndexQuotes', () => ({
  INDEX_REFRESH_MS: 1_000,
  cachedMarketIndexQuotes: () => state.empty, loadMarketIndexQuotes: state.load,
  nextMarketIndexRefreshAt: () => Date.now() + 1_000,
  persistMarketIndexQuotes: vi.fn(),
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root
let allowed = true
let indexIds: [string, string] | undefined
let result: ReturnType<typeof useMarketIndexQuotes>
function Capture() { result = useMarketIndexQuotes(allowed, indexIds); return null }
const render = () => act(async () => root.render(<Capture />))

beforeEach(() => {
  vi.useFakeTimers()
  livePace.restartBeat(0)
  state.open = true
  state.load.mockReset().mockResolvedValue({ quotes: { '^NSEI': { price: 25_000, change: 100, pct: 0.4, at: Date.now() } }, checkedAt: Date.now(), unavailable: [] })
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  allowed = true
  indexIds = undefined
  root = createRoot(document.createElement('div'))
})
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers() })

describe('index quote refresh lifecycle', () => {
  it('refreshes selected global markets outside NSE hours and pauses when hidden', async () => {
    vi.setSystemTime(new Date('2026-11-09T15:00:00Z'))
    state.open = false
    indexIds = ['sp-500', 'nasdaq-composite']
    await render()
    expect(state.load.mock.calls[0][2]).toEqual(indexIds)
    await act(async () => vi.advanceTimersByTime(5_000))
    expect(state.load).toHaveBeenCalledTimes(2)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); vi.advanceTimersByTime(5_000) })
    expect(state.load).toHaveBeenCalledTimes(2)
  })

  it.each(['2026-11-14T15:00:00Z', '2026-11-09T02:00:00Z'])('does not continuously poll closed global markets at %s', async (date) => {
    vi.setSystemTime(new Date(date))
    state.open = false
    indexIds = ['sp-500', 'nasdaq-composite']
    await render()
    await act(async () => vi.advanceTimersByTime(5_000))
    expect(state.load).toHaveBeenCalledOnce()
  })

  it('cancels the previous selection and ignores its late result', async () => {
    let complete!: (value: typeof state.empty) => void
    state.load.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve }))
    await render()
    const signal = state.load.mock.calls[0][0] as AbortSignal
    indexIds = ['sp-500', 'dax']
    const selected = { quotes: { '^GSPC': { price: 6_000, change: 10, pct: 0.2, at: Date.now() } }, checkedAt: Date.now(), unavailable: [] }
    state.load.mockResolvedValueOnce(selected)
    await render()
    expect(signal.aborted).toBe(true)
    expect(result.quotes).toEqual(selected.quotes)
    await act(async () => complete({ quotes: {}, checkedAt: 123, unavailable: [] }))
    expect(result.quotes).toEqual(selected.quotes)
  })

  it('makes no request before permission and clears visible quotes after permission is removed', async () => {
    allowed = false
    await render()
    expect(state.load).not.toHaveBeenCalled()
    allowed = true
    await render()
    expect(state.load).toHaveBeenCalledTimes(1)
    expect(result.quotes['^NSEI'].price).toBe(25_000)
    const signal = state.load.mock.calls[0][0] as AbortSignal
    allowed = false
    await render()
    expect(signal.aborted).toBe(false)
    expect(result.quotes).toEqual({})
    await act(async () => vi.advanceTimersByTime(90_000))
    expect(state.load).toHaveBeenCalledTimes(1)
  })

  it('loads once on entry and polls only while the Indian market is open', async () => {
    state.open = false
    await render()
    await act(async () => vi.advanceTimersByTime(90_000))
    expect(state.load).toHaveBeenCalledTimes(1)
    state.open = true
    await act(async () => vi.advanceTimersByTime(5_000))
    expect(state.load).toHaveBeenCalledTimes(2)
    state.open = false
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(state.load).toHaveBeenCalledTimes(3)
  })

  it('checks the final index prices once when the market closes without a navigation', async () => {
    await render()
    expect(state.load).toHaveBeenCalledTimes(1)
    state.open = false
    await act(async () => vi.advanceTimersByTime(5_000))
    expect(state.load).toHaveBeenCalledTimes(2)
    expect(state.load.mock.calls[1][1]).toBe(true)
    await act(async () => vi.advanceTimersByTime(90_000))
    expect(state.load).toHaveBeenCalledTimes(2)
  })

  it('aborts pending work on permission removal and ignores late results', async () => {
    let complete!: (value: typeof state.empty) => void
    state.load.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve }))
    await render()
    const signal = state.load.mock.calls[0][0] as AbortSignal
    allowed = false
    await render()
    expect(signal.aborted).toBe(true)
    await act(async () => complete({ quotes: {}, checkedAt: 123, unavailable: [] }))
    expect(result.checkedAt).toBe(0)
  })
})
