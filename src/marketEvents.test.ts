import { describe, expect, it, vi } from 'vitest'
import { createMarketEventsLoader } from './marketEvents'
import type { MarketEventPayload } from './marketEventsProtocol'
import type { Position } from './types'

const NOW = Date.parse('2026-10-27T12:00:00Z')
const position: Position = { id: 'infy', ticker: 'INFY', name: 'Infosys', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100, exchange: 'NSE', exchangeSource: 'explicit', currency: 'INR', providerSymbol: 'INFY.NS', isin: 'INE009A01021' }
const event: MarketEventPayload = { id: 'meeting:INFY', symbol: 'INFY', title: 'Financial Results', kind: 'results', date: '2026-10-28', dateLabel: 'Meeting date', source: 'NSE', sourceUrl: 'https://www.nseindia.com/companies-listing/corporate-filings-board-meetings' }
const response = (events: unknown[] = [event], issues: unknown[] = []) => Response.json({ events, issues, fetchedAt: NOW })

describe('company event loading', () => {

  it('runs at most three symbol batches together and starts queued batches as slots open', async () => {
    const pending: (() => void)[] = []
    const fetcher = vi.fn<typeof fetch>(() => new Promise((resolve) => { pending.push(() => resolve(response([]))) }))
    const positions = Array.from({ length: 76 }, (_, index) => ({ ...position, id: `holding-${index}`, ticker: `STOCK${index}`, providerSymbol: `STOCK${index}.NS`, isin: undefined }))
    const loading = createMarketEventsLoader(fetcher, () => NOW)(positions)
    expect(fetcher).toHaveBeenCalledTimes(3)
    pending[1]()
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4))
    for (const resolve of pending) resolve()
    expect((await loading).issues).toEqual([])
  })

  it('bypasses cached results only for an explicit refresh', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response())
    const load = createMarketEventsLoader(fetcher, () => NOW)
    await load([position])
    fetcher.mockImplementation(async () => response([{ ...event, id: 'new-event' }]))
    expect((await load([position])).events[0].id).toBe(event.id)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect((await load([position], { forceRefresh: true })).events[0].id).toBe('new-event')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect((await load([position])).events[0].id).toBe('new-event')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('attaches a verified NSE holding identity and caches a response', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response())
    const load = createMarketEventsLoader(fetcher, () => NOW)
    const feed = await load([position])
    expect(feed.events).toEqual([expect.objectContaining({ holdingId: 'infy', holdingName: 'Infosys', instrumentIdentity: expect.stringContaining('INFY') })])
    expect(feed.issues).toEqual([])
    await load([position])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/api/events?symbols=INFY')
  })

  it('does not request unsupported venues, inferred listings, funds or conflicting mappings', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const feed = await createMarketEventsLoader(fetcher, () => NOW)([
      { ...position, exchange: 'BSE', providerSymbol: 'INFY.BO' }, { ...position, exchangeSource: 'inferred' },
      { ...position, type: 'mutual-fund' }, { ...position, providerSymbol: 'OTHER.NS' },
    ])
    expect(fetcher).not.toHaveBeenCalled()
    expect(feed.issues.map(issue => issue.message).join(' ')).toMatch(/BSE|NSE listing|Mutual fund/)
  })

  it('rejects a contradictory ISIN and does not guess between conflicting same-symbol listings', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response([{ ...event, isin: 'INE000A01010' }]))
    const mismatch = await createMarketEventsLoader(fetcher, () => NOW)([position])
    expect(mismatch.events).toEqual([])
    expect(mismatch.issues.some(issue => issue.message.includes('ISIN mismatch') && issue.message.includes(position.name))).toBe(true)
    fetcher.mockImplementation(async () => response())
    const ambiguous = await createMarketEventsLoader(fetcher, () => NOW)([position, { ...position, id: 'conflict', isin: 'INE000A01010' }])
    expect(ambiguous.events).toEqual([])
  })

  it('filters invalid dates, unsafe source links and unrelated server symbols', async () => {
    const load = createMarketEventsLoader(vi.fn(async () => response([
      { ...event, date: '2026-02-31' }, { ...event, sourceUrl: 'javascript:alert(1)' }, { ...event, symbol: 'OTHER' },
    ])), () => NOW)
    const feed = await load([position])
    expect(feed.events).toEqual([])
    expect(feed.issues[0].message).toContain('omitted')
  })

  it('preserves partial-source issues and explains network failures', async () => {
    const partial = await createMarketEventsLoader(vi.fn(async () => response([event], [{ source: 'NSE filings', message: 'Unavailable' }])), () => NOW)([position])
    expect(partial.events).toHaveLength(1)
    expect(partial.issues).toHaveLength(1)
    const failed = await createMarketEventsLoader(vi.fn(async () => { throw new Error('Offline') }), () => NOW)([position])
    expect(failed.events).toEqual([])
    expect(failed.fetchedAt).toBe(0)
    expect(failed.issues[0].message).toContain('unavailable')
  })

})
