// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWatchQuotes } from './useWatchQuotes'
import type { WatchSecurity } from './watchSecurity'

const { fetchWatchQuote } = vi.hoisted(() => ({ fetchWatchQuote: vi.fn() }))
vi.mock('./watchSecuritySearch', () => ({ fetchWatchQuote }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const stock = (symbol: string): WatchSecurity => ({ kind: 'equity', symbol: `${symbol}.NS`, isin: 'INE467B01029', type: 'stock', name: symbol })
const MINUTE = 60_000
let root: Root
let watched: WatchSecurity[]
let revision: number
function Capture() { useWatchQuotes(watched, true, Date.now(), revision); return null }
const render = () => act(async () => root.render(<Capture />))
/** The monitor's clock re-renders once a minute. */
const pass = async (minutes: number) => {
  for (let minute = 0; minute < minutes; minute += 1) { vi.advanceTimersByTime(MINUTE); await render() }
}
const start = async (at: string) => { vi.setSystemTime(new Date(at)); await render() }

beforeEach(() => {
  vi.useFakeTimers()
  fetchWatchQuote.mockReset().mockImplementation(async () => ({ price: 100, at: Date.now(), fetchedAt: Date.now(), source: 'yahoo' }))
  watched = [stock('TCS')]
  revision = 0
  root = createRoot(document.createElement('div'))
})
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers() })

describe('watched stock refreshes', () => {
  it('checks every five minutes while NSE is open', async () => {
    await start('2026-11-18T05:30:00Z')
    await pass(30)
    expect(fetchWatchQuote).toHaveBeenCalledTimes(7)
  })

  it.each([['a weekend', '2026-11-21T06:00:00Z'], ['a holiday', '2026-12-25T06:00:00Z'], ['a year without a bundled calendar', '2028-01-08T06:00:00Z']])('loads once on %s', async (_label, at) => {
    await start(at)
    await pass(120)
    expect(fetchWatchQuote).toHaveBeenCalledOnce()
  })

  it('stops once the closing price has settled and resumes at the next open', async () => {
    await start('2026-11-18T09:55:00Z')
    await pass(25)
    expect(fetchWatchQuote).toHaveBeenCalledTimes(6)
    await pass(120)
    expect(fetchWatchQuote).toHaveBeenCalledTimes(6)
    vi.setSystemTime(new Date('2026-11-19T03:44:00Z'))
    await render()
    expect(fetchWatchQuote).toHaveBeenCalledTimes(6)
    await pass(1)
    expect(fetchWatchQuote).toHaveBeenCalledTimes(7)
  })

  it('still loads a new security, a failed quote and a manual refresh while NSE is shut', async () => {
    fetchWatchQuote.mockResolvedValueOnce(null)
    await start('2026-11-21T06:00:00Z')
    await pass(5)
    expect(fetchWatchQuote).toHaveBeenCalledTimes(2)
    watched = [stock('TCS'), stock('INFY')]
    await render()
    expect(fetchWatchQuote).toHaveBeenCalledTimes(3)
    expect(fetchWatchQuote.mock.lastCall?.[0]).toMatchObject({ symbol: 'INFY.NS' })
    revision += 1
    await render()
    expect(fetchWatchQuote).toHaveBeenCalledTimes(5)
  })
})
