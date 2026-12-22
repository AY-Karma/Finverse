import { describe, expect, it, vi } from 'vitest'
import { createIpoHandler, parseIpoDirectory } from '../api/ipos'
import { nseDate, nsePriceBand, parseNseIpos, parseNseLot } from '../api/_nseIpos'
import { isIpoFeed, isIpoSourceUrl, type IpoFeed } from './ipoProtocol'

const NOW = Date.parse('2026-11-07T14:00:00Z')
const sourceRow = (overrides = {}) => ({ slug: 'antala-industries-ipo', name: 'Antala Industries Limited', board: 'SME', status: 'CLOSED',
  openDate: '2026-10-29T00:00:00Z', closeDate: '2026-11-05T00:00:00Z', listingDate: '2026-11-11T00:00:00Z',
  priceMin: 62, priceMax: 66, lotSize: 2000, lastGmp: null, ...overrides })
const directory = (rows = [sourceRow()]) => ({ ok: true, ipos: rows })
/** Answers only Xflot, as when NSE is unreachable. */
const isXflot = (input: unknown) => String(input).includes('xflot.com')
const request = () => new Request('http://localhost/api/ipos')

describe('IPO directory and reported GMP', () => {
  it('keeps genuine zero separate from missing and rejects disputed fallback quotes', () => {
    const rows = parseIpoDirectory(directory([
      sourceRow({ slug: 'zero', name: 'Zero issuer', lastGmp: 0 }), sourceRow({ slug: 'missing', name: 'Missing issuer', lastGmp: '' }),
      sourceRow({ slug: 'disputed', name: 'Disputed issuer', lastGmp: 30, gmpDisputed: true }),
    ]), NOW)
    expect(rows.map((row) => row.gmp?.amount ?? null)).toEqual([0, null, null])
    expect(rows[0].gmp?.observedAt).toBeNull()
  })

  it('uses explicit listing and bidding dates rather than stale lifecycle labels', () => {
    const issues = parseIpoDirectory(directory([
      sourceRow({ slug: 'listed', name: 'Listed issuer', listingDate: '2026-11-06', status: 'OPEN' }),
      sourceRow({ slug: 'next', name: 'Next issuer', openDate: '2026-11-09', closeDate: '2026-11-11', listingDate: null, status: 'CLOSED' }),
      sourceRow({ slug: 'closed', name: 'Closed issuer', listingDate: null, status: 'OPEN' }),
    ]), NOW)
    expect(issues.map((issue) => issue.status)).toEqual(['LISTED', 'UPCOMING', 'CLOSED'])
  })

  it('fails closed when the directory format changes', () => {
    expect(() => parseIpoDirectory({ ok: true, ipos: [{ name: 'Unrecognized format' }] }, NOW)).toThrow()
    expect(() => parseIpoDirectory({ ok: false, ipos: [] }, NOW)).toThrow()
  })

  it('collapses identical records and omits only conflicting duplicate identities', () => {
    const warnings: string[] = []
    const issues = parseIpoDirectory(directory([
      sourceRow(), sourceRow(),
      sourceRow({ slug: 'conflict', closeDate: '2026-11-03' }),
      sourceRow({ slug: 'conflict', closeDate: '2026-11-04' }),
      sourceRow({ slug: 'healthy', name: 'Another Issuer' }),
    ]), NOW, warnings)
    expect(issues.map((issue) => issue.id)).toEqual(['xflot:antala-industries-ipo', 'xflot:healthy'])
    expect(warnings).toEqual(['Omitted 1 issue with conflicting source records.'])
  })

  it('consolidates legal-name duplicates for the same priced offer and keeps its listed record', () => {
    const issues = parseIpoDirectory(directory([
      sourceRow({ slug: 'tonbo-old', name: 'Tonbo Imaging India Limited', board: 'MAINBOARD', openDate: '2026-10-15', closeDate: '2026-10-19', listingDate: null, priceMin: 665, priceMax: 700, lotSize: null }),
      sourceRow({ slug: 'tonbo-listed', name: 'Tonbo Imaging India', board: 'MAINBOARD', openDate: '2026-10-15', closeDate: '2026-10-19', listingDate: '2026-10-23', priceMin: 665, priceMax: 700, lotSize: 21 }),
      sourceRow({ slug: 'different-offer', name: 'Tonbo Imaging India', board: 'MAINBOARD', openDate: '2025-10-15', closeDate: '2025-10-19', listingDate: '2025-10-23', priceMin: 665, priceMax: 700 }),
    ]), NOW)
    expect(issues).toHaveLength(2)
    expect(issues.find((issue) => issue.closeDate === '2026-10-19')).toMatchObject({
      id: 'xflot:tonbo-listed', status: 'LISTED', listingDate: '2026-10-23', lotSize: 21,
    })
  })

  it('validates dates, response bounds and safe provider URLs', () => {
    expect(isIpoSourceUrl('https://gmptoday.in/ipo/antala/')).toBe(true)
    expect(isIpoSourceUrl('https://gmptoday.in.evil.test/')).toBe(false)
    expect(isIpoSourceUrl('javascript:alert(1)')).toBe(false)
    const payload: IpoFeed = { issues: parseIpoDirectory(directory(), NOW), fetchedAt: NOW, sources: [], warnings: [], stale: false }
    expect(isIpoFeed(payload)).toBe(true)
    expect(isIpoFeed({ ...payload, issues: [{ ...payload.issues[0], listingDate: '2026-02-31' }] })).toBe(false)
    expect(isIpoFeed({ ...payload, issues: [payload.issues[0], payload.issues[0]] })).toBe(false)
    expect(isIpoFeed({ ...payload, disclaimer: 'Provider disclaimer.' })).toBe(true)
    expect(isIpoFeed({ ...payload, disclaimer: 'x'.repeat(2001) })).toBe(false)
  })
})

describe('GET /api/ipos', () => {
  it('deduplicates concurrent requests and caches a shared public snapshot', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => isXflot(input) ? Response.json(directory()) : Response.json([]))
    const handler = createIpoHandler({ fetcher, now: () => NOW })
    const responses = await Promise.all([handler(request()), handler(request()), handler(request())])
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(responses[0].headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=3600, must-revalidate')
    const body = await responses[0].json()
    expect(isIpoFeed(body)).toBe(true)
    expect(body.issues).toHaveLength(1)
    expect((await handler(request())).ok).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('retains a successful snapshot through later source failures without freshening it', async () => {
    let at = NOW, failed = false
    const fetcher = vi.fn<typeof fetch>(async () => failed ? new Response('', { status: 503 })
      : Response.json({ ...directory(), disclaimer: 'Aggregated public information. GMP is unofficial.' }))
    const handler = createIpoHandler({ fetcher, now: () => at })
    await handler(request())
    failed = true
    at += 3_600_001
    const response = await handler(request())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=60, must-revalidate')
    expect(body.issues).toHaveLength(1)
    expect(body.fetchedAt).toBe(NOW)
    expect(body.stale).toBe(true)
    expect(body.warnings).toEqual(['IPO details could not be refreshed. Showing the last available data when possible.'])
    expect(body.disclaimer).toBe('Aggregated public information. GMP is unofficial.')
  })

  it('does not replace an existing directory with an unexpected empty refresh', async () => {
    let at = NOW
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(directory(at === NOW ? [sourceRow()] : [])))
    const handler = createIpoHandler({ fetcher, now: () => at })
    await handler(request())
    at += 3_600_001
    const body = await (await handler(request())).json()
    expect(body.issues).toHaveLength(1)
    expect(body.fetchedAt).toBe(NOW)
    expect(body.stale).toBe(true)
  })

  it('rejects unsupported requests before any provider access and reports a cold core outage', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }))
    const handler = createIpoHandler({ fetcher, now: () => NOW })
    expect((await handler(new Request('http://localhost/api/ipos', { method: 'POST' }))).status).toBe(405)
    expect((await handler(new Request('http://localhost/api/ipos?holdings=TCS'))).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
    expect((await handler(request())).status).toBe(502)
  })
})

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
    const { issues, known } = parseNseIpos(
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
    expect(known.get('old')).toBe('2025-01-02')
    expect(() => parseNseIpos({ error: true }, [], [], NOW)).toThrow()
    expect(() => parseNseIpos([{ changed: true }], [], [], NOW)).toThrow()
  })
})

describe('GET /api/ipos with NSE and Xflot together', () => {
  const answer = (routes: { current?: unknown; past?: unknown; xflot?: unknown; lots?: unknown; guru?: unknown }) => vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    const body = isXflot(url) ? routes.xflot : url.includes('ipoguru.in') ? routes.guru : url.includes('ipo-current-issue') ? routes.current : url.includes('public-past-issues') ? routes.past : url.includes('ipo-detail') ? routes.lots : []
    return body === undefined ? new Response('', { status: 503 }) : Response.json(body)
  })

  it('takes issues, dates and prices from NSE and adds only what Xflot reports about them', async () => {
    const fetcher = answer({ current: [nseOpen()], past: [nsePast()], lots: lot('150 Equity Shares and in multiples thereof'), xflot: directory([
      sourceRow({ slug: 'harbour-foods-ipo', name: 'Harbour Foods', board: 'MAINBOARD', status: 'CLOSED', openDate: '2026-11-05', closeDate: '2026-11-06', listingDate: null, priceMin: 95, priceMax: 100, lotSize: 10, lastGmp: 12, lastGmpPct: 12 }),
      sourceRow({ slug: 'quarry-works', name: 'Quarry Works Ltd', board: 'MAINBOARD', status: 'UPCOMING', openDate: null, closeDate: null, listingDate: null }),
      sourceRow({ slug: 'elsewhere', name: 'Listed Elsewhere Limited' }),
    ]) })
    const response = await createIpoHandler({ fetcher, now: () => NOW })(request())
    const body = await response.json() as IpoFeed
    expect(isIpoFeed(body)).toBe(true)
    expect(body.issues.map((issue) => [issue.id, issue.status])).toEqual([['nse:HARBOUR', 'OPEN'], ['nse:QUARRY', 'LISTED'], ['xflot:elsewhere', 'CLOSED']])
    expect(body.issues[0]).toMatchObject({ openDate: '2026-11-06', closeDate: '2026-11-10', lotSize: 150, gmpSlug: 'harbour-foods-ipo', gmp: { amount: 12 } })
    expect(body.sources.map((source) => source.name)).toEqual(['NSE', 'Xflot'])
    expect(body.stale).toBe(false)
  })

  it('does not attach a GMP percentage quoted against another price band', async () => {
    const fetcher = answer({ current: [nseOpen()], past: [], lots: {}, xflot: directory([
      sourceRow({ slug: 'harbour-foods-ipo', name: 'Harbour Foods', board: 'MAINBOARD', openDate: '2026-11-06', closeDate: '2026-11-10', listingDate: null, priceMin: 80, priceMax: 85, lastGmp: 12 })]) })
    const body = await (await createIpoHandler({ fetcher, now: () => NOW })(request())).json() as IpoFeed
    expect(body.issues).toHaveLength(1)
    expect(body.issues[0]).toMatchObject({ priceMax: 100, gmp: null })
  })

  it('still serves current issues when Xflot is down, and asks for GMP again sooner', async () => {
    const response = await createIpoHandler({ fetcher: answer({ current: [nseOpen()], past: [nsePast()], lots: {} }), now: () => NOW })(request())
    const body = await response.json() as IpoFeed
    expect(body).toMatchObject({ stale: false, warnings: ['Some IPO sources could not be refreshed.'] })
    expect(body.issues.map((issue) => issue.id)).toEqual(['nse:HARBOUR', 'nse:QUARRY'])
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=600, must-revalidate')
  })

  it('falls back to Xflot without calling it fresh, then returns to NSE', async () => {
    let at = NOW
    const routes: Parameters<typeof answer>[0] = { past: [nsePast()], lots: {}, xflot: directory() }
    const handler = createIpoHandler({ fetcher: answer(routes), now: () => at })
    const first = await handler(request())
    expect(await first.json()).toMatchObject({ stale: true, issues: [{ id: 'xflot:antala-industries-ipo' }], sources: [{ name: 'Xflot' }] })
    expect(first.headers.get('vercel-cdn-cache-control')).toBe('public, s-maxage=60, must-revalidate')
    routes.current = [nseOpen()]
    at += 60_001
    const next = await (await handler(request())).json() as IpoFeed
    expect(next.stale).toBe(false)
    expect(next.issues.map((issue) => issue.id)).toContain('nse:HARBOUR')
  })

  // Shaped like the example response in IPO Guru's API reference.
  const guruRow = (overrides = {}) => ({ slug: 'harbour-foods-ipo', name: 'Harbour Foods', display_name: 'Harbour', type: 'Mainboard', sub_type: 'Equity', status: 'Open',
    open_date: '2026-11-06', close_date: '2026-11-10', allotment_date: '2026-11-11', listing_date: null, price_band: '95-100', price_min: 95, price_max: 100, lot_size: 150,
    gmp: { price: '7.5', percentage: '7.50', kostak: null, updated_at: '2026-11-07T07:06:09.000000Z' }, web_url: 'https://www.ipoguru.in/ipo/harbour-foods-ipo', ...overrides })
  const guru = (...data: unknown[]) => ({ success: true, plan: 'free', count: data.length, data })

  it('adds timed GMP and BSE-only issues from IPO Guru when a key is configured', async () => {
    const fetcher = answer({ current: [nseOpen()], past: [nsePast()], lots: {}, xflot: directory([]), guru: guru(guruRow(),
      guruRow({ slug: 'brand-name-ipo', name: 'Quarry', open_date: '2026-10-29', close_date: '2026-11-02', listing_date: '2026-11-05', price_min: 78, price_max: 82, gmp: { price: '0', percentage: '0', updated_at: '2026-11-04T07:00:00Z' } }),
      guruRow({ slug: 'bse-only-sme-ipo', name: 'Bse Only Works', type: 'SME', price_min: 50, price_max: 52, gmp: { price: null } }),
      guruRow({ slug: 'later-ipo', name: 'Later Limited', status: 'Upcoming', dates_tba: true, open_date: null, close_date: null, price_min: null, price_max: null, lot_size: null, gmp: { price: '12', percentage: null, updated_at: null } }),
      guruRow({ slug: 'trust-ipo', name: 'Some InvIT', sub_type: 'Trust' })) })
    const response = await createIpoHandler({ fetcher, now: () => NOW, ipoGuruKey: 'secret' })(request())
    const body = await response.json() as IpoFeed
    expect(isIpoFeed(body)).toBe(true)
    const byId = Object.fromEntries(body.issues.map((issue) => [issue.id, issue]))
    expect(Object.keys(byId).sort()).toEqual(['ipoguru:bse-only-sme-ipo', 'ipoguru:later-ipo', 'nse:HARBOUR', 'nse:QUARRY'])
    expect(byId['nse:HARBOUR']).toMatchObject({ allotmentDate: '2026-11-11', lotSize: 150, gmp: { amount: 7.5, percent: 7.5, source: 'IPO Guru', sourceUpdatedAt: Date.parse('2026-11-07T07:06:09Z') } })
    // The legal and brand names differ; the same dates and price identify the offer, and zero is a real quote.
    expect(byId['nse:QUARRY'].gmp?.amount).toBe(0)
    expect(byId['ipoguru:bse-only-sme-ipo']).toMatchObject({ board: 'SME', status: 'OPEN', lotSize: null, gmp: null })
    // A premium without a time is not shown.
    expect(byId['ipoguru:later-ipo']).toMatchObject({ status: 'UPCOMING', gmp: null })
    expect(body.sources.map((source) => source.name)).toEqual(['NSE', 'IPO Guru', 'Xflot'])
    const calls = fetcher.mock.calls.filter(([, init]) => new Headers(init?.headers).has('x-api-key'))
    expect(calls.map(([url, init]) => [new URL(String(url)).hostname, init?.redirect])).toEqual([['www.ipoguru.in', 'error']])
    expect(JSON.stringify(body)).not.toContain('secret')
  })

  it('never calls IPO Guru without a key, and keeps its last GMP through a short outage', async () => {
    const keyless = answer({ current: [nseOpen()], past: [], lots: {}, xflot: directory([]) })
    await createIpoHandler({ fetcher: keyless, now: () => NOW })(request())
    expect(keyless.mock.calls.some(([url]) => String(url).includes('ipoguru'))).toBe(false)

    let at = NOW
    const routes: Parameters<typeof answer>[0] = { current: [nseOpen()], past: [], lots: {}, xflot: directory([]), guru: guru(guruRow()) }
    const handler = createIpoHandler({ fetcher: answer(routes), now: () => at, ipoGuruKey: 'secret' })
    await handler(request())
    routes.guru = undefined
    at += 3_600_001
    const body = await (await handler(request())).json() as IpoFeed
    expect(body).toMatchObject({ stale: false, warnings: ['Some IPO sources could not be refreshed.'], issues: [{ gmp: { amount: 7.5 } }] })
    at += 86_400_001
    expect((await (await handler(request())).json() as IpoFeed).issues[0].gmp).toBeNull()
  })

  it('keeps a lot size once found and asks again soon for a missing one', async () => {
    let at = NOW
    const routes: Parameters<typeof answer>[0] = { current: [nseOpen()], past: [], xflot: directory([]) }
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
    expect((await (await handler(request())).json() as IpoFeed).issues[0].lotSize).toBe(150)
  })
})
