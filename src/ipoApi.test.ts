import { describe, expect, it, vi } from 'vitest'
import { createIpoHandler } from '../api/ipos'
import { nseDate, nsePriceBand, parseNseIpos, parseNseLot } from '../api/_nseIpos'
import { isIpoFeed, isIpoSourceUrl, type IpoFeed } from './ipoProtocol'

const NOW = Date.parse('2026-11-07T14:00:00Z')
const request = () => new Request('http://localhost/api/ipos')
const nseOpen = (overrides = {}) => ({ companyName: 'Harbour Foods Limited', symbol: 'HARBOUR', series: 'EQ', status: 'Active',
  issueStartDate: '06-Nov-2026', issueEndDate: '10-Nov-2026', issuePrice: 'Rs.95 to Rs.100', issueType: 'Fresh Issue', ...overrides })
const nsePast = (overrides = {}) => ({ company: 'Quarry Works Limited', symbol: 'QUARRY', securityType: 'Equity',
  ipoStartDate: '29-OCT-2026', ipoEndDate: '02-NOV-2026', listingDate: '05-NOV-2026', priceRange: 'Rs. 78 to RS.82  ', issuePrice: '82', issueType: 'Fresh Issue', ...overrides })
const lot = (quantity: string) => ({ issueInfo: { dataList: [{ title: 'Bid Lot', value: 'x' }, null, { title: 'Minimum Order Quantity', value: quantity }] } })

describe('NSE issue lists', () => {
  it('reads the date and price formats NSE uses, and nothing it cannot', () => {
    expect(['18-Dec-2026', '21-DEC-2026', '-', '31-FEB-2026', null].map(nseDate)).toEqual(['2026-12-18', '2026-12-21', null, null, null])
    expect(nsePriceBand('Rs. 1,585 to RS.1665\r')).toEqual({ low: 1585, high: 1665 })
    expect(nsePriceBand('Rs.99')).toEqual({ low: 99, high: 99 })
    expect(['-', '', 'Rs.120 to Rs.100', '1 to 2 to 3', undefined].map(nsePriceBand)).toEqual([null, null, null, null, null])
    expect(parseNseLot(lot('1,200 Equity Shares'))).toBe(1200)
    expect([parseNseLot(lot('ask the broker')), parseNseLot(null), parseNseLot({ issueInfo: {} })]).toEqual([null, null, null])
  })

  it('keeps company shares with their status and drops debt, trusts, withdrawn and old issues', () => {
    const issues = parseNseIpos(
      [nseOpen(), nseOpen({ companyName: 'Road InvIT', symbol: 'ROADINV', series: 'IV' }), nseOpen({ companyName: 'Tiny Tools Limited', symbol: 'TINY', series: 'SME' })],
      [nseOpen({ companyName: 'Next Mills Limited', symbol: 'NEXT', issueStartDate: '09-Nov-2026', issueEndDate: '11-Nov-2026', issuePrice: '-' })],
      [nsePast(), nsePast({ company: 'Awaiting Limited', symbol: 'AWAIT', listingDate: '-' }), nsePast({ company: 'Bond Limited', symbol: 'BOND', securityType: 'DEBT' }),
        nsePast({ company: 'Gone Limited', symbol: 'GONE', issueType: 'Issue Withdrawn' }),
        nsePast({ company: 'Relisted Limited', symbol: 'RELIST', ipoStartDate: '21-MAY-2025', ipoEndDate: '23-MAY-2025', listingDate: '02-NOV-2026' }),
        nsePast({ company: 'Old Limited', symbol: 'OLD', ipoStartDate: '02-JAN-2025', ipoEndDate: '06-JAN-2025', listingDate: '09-JAN-2025' })], NOW)
    expect(issues.map((issue) => [issue.id, issue.board, issue.status])).toEqual([
      ['nse:QUARRY', 'MAINBOARD', 'LISTED'], ['nse:AWAIT', 'MAINBOARD', 'CLOSED'], ['nse:HARBOUR', 'MAINBOARD', 'OPEN'], ['nse:TINY', 'SME', 'OPEN'], ['nse:NEXT', 'MAINBOARD', 'UPCOMING'],
    ])
    expect(issues[2]).toMatchObject({ priceMin: 95, priceMax: 100, openDate: '2026-11-06', closeDate: '2026-11-10' })
    expect(() => parseNseIpos({ error: true }, [], [], NOW)).toThrow()
    expect(() => parseNseIpos([{ changed: true }], [], [], NOW)).toThrow()
  })
})

describe('IPO feed validation', () => {
  it('validates dates, response bounds and safe source URLs', () => {
    expect(isIpoSourceUrl('https://www.nseindia.com/market-data')).toBe(true)
    // Reminders saved while Xflot was the source still link there.
    expect(isIpoSourceUrl('https://www.xflot.com/ipo/example')).toBe(true)
    expect(isIpoSourceUrl('https://www.nseindia.com.evil.test/')).toBe(false)
    expect(isIpoSourceUrl('javascript:alert(1)')).toBe(false)
    const payload: IpoFeed = { issues: parseNseIpos([nseOpen()], [], [], NOW), fetchedAt: NOW, sources: [], warnings: [], stale: false }
    expect(isIpoFeed(payload)).toBe(true)
    expect(isIpoFeed({ ...payload, issues: [{ ...payload.issues[0], listingDate: '2026-02-31' }] })).toBe(false)
    expect(isIpoFeed({ ...payload, issues: [payload.issues[0], payload.issues[0]] })).toBe(false)
  })
})

describe('GET /api/ipos', () => {
  /** A list left out answers 503, except the optional upcoming list. */
  const answer = (routes: { current?: unknown; past?: unknown; lots?: unknown }) => vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    const body = url.includes('ipo-current-issue') ? routes.current : url.includes('public-past-issues') ? routes.past : url.includes('ipo-detail') ? routes.lots : []
    return body === undefined ? new Response('', { status: 503 }) : Response.json(body)
  })
  const load = async (handler: ReturnType<typeof createIpoHandler>) => await (await handler(request())).json() as IpoFeed

  it('reads only NSE, shares one snapshot between concurrent requests and puts open issues first', async () => {
    const fetcher = answer({ current: [nseOpen()], past: [nsePast()], lots: lot('150 Equity Shares and in multiples thereof') })
    const handler = createIpoHandler({ fetcher, now: () => NOW })
    const [response] = await Promise.all([handler(request()), handler(request()), handler(request())])
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=3600, must-revalidate')
    const body = await response.json() as IpoFeed
    expect(isIpoFeed(body)).toBe(true)
    expect(body).toMatchObject({ stale: false, warnings: [], sources: [{ name: 'NSE' }] })
    expect(body.issues.map((issue) => [issue.id, issue.status, issue.lotSize])).toEqual([['nse:HARBOUR', 'OPEN', 150], ['nse:QUARRY', 'LISTED', null]])
    expect((await handler(request())).ok).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(new Set(fetcher.mock.calls.map(([url]) => new URL(String(url)).hostname))).toEqual(new Set(['www.nseindia.com']))
  })

  it('retains a successful snapshot through a later outage without freshening it, then recovers', async () => {
    let at = NOW
    const routes: Parameters<typeof answer>[0] = { current: [nseOpen()], past: [nsePast()], lots: lot('150 Equity Shares') }
    const handler = createIpoHandler({ fetcher: answer(routes), now: () => at })
    await handler(request())
    routes.current = undefined
    at += 3_600_001
    const response = await handler(request())
    expect(response.status).toBe(200)
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=60, must-revalidate')
    const body = await response.json() as IpoFeed
    expect(body).toMatchObject({ fetchedAt: NOW, stale: true, warnings: ['IPO details could not be refreshed. Showing the last available data when possible.'] })
    expect(body.issues).toHaveLength(2)
    routes.current = [nseOpen()]
    at += 60_001
    expect(await load(handler)).toMatchObject({ fetchedAt: at, stale: false, warnings: [] })
  })

  it('does not replace an existing list with an unexpected empty refresh', async () => {
    let at = NOW
    const routes: Parameters<typeof answer>[0] = { current: [nseOpen()], past: [], lots: lot('150 Equity Shares') }
    const handler = createIpoHandler({ fetcher: answer(routes), now: () => at })
    await handler(request())
    routes.current = []
    at += 3_600_001
    const body = await load(handler)
    expect(body.issues).toHaveLength(1)
    expect(body).toMatchObject({ fetchedAt: NOW, stale: true })
  })

  it('rejects unsupported requests before any provider access and reports a cold outage', async () => {
    const fetcher = answer({})
    const handler = createIpoHandler({ fetcher, now: () => NOW })
    expect((await handler(new Request('http://localhost/api/ipos', { method: 'POST' }))).status).toBe(405)
    expect((await handler(new Request('http://localhost/api/ipos?holdings=TCS'))).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
    expect((await handler(request())).status).toBe(502)
  })

  it('keeps a lot size once found and asks again soon for a missing one', async () => {
    let at = NOW
    const routes: Parameters<typeof answer>[0] = { current: [nseOpen()], past: [] }
    const handler = createIpoHandler({ fetcher: answer(routes), now: () => at })
    const first = await handler(request())
    expect((await first.json() as IpoFeed).issues[0].lotSize).toBeNull()
    expect(first.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=600, must-revalidate')
    routes.lots = lot('150 Equity Shares')
    at += 600_001
    const second = await handler(request())
    expect((await second.json() as IpoFeed).issues[0].lotSize).toBe(150)
    expect(second.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=3600, must-revalidate')
    routes.lots = undefined
    at += 3_600_001
    expect((await load(handler)).issues[0].lotSize).toBe(150)
  })
})
