import { expect, it, vi } from 'vitest'
import { createHealthReferenceHandler, parseIndexEarnings, parseSurveillance, surveillanceStatus } from '../api/healthReference'
import { HEALTH_REFERENCE_TTL, parseHealthReference } from './healthReferenceProtocol'

const row = (symbol: string, isin: string, survDesc: string) => ({ symbol, isin, survDesc })
const asm = JSON.stringify({
  longterm: { data: [row('HFCL', 'INE548A01028', 'Long Term Additional Surveillance Measure (LTASM) - Stage II'), row('DUAL', 'INE000A01011', 'Long Term Additional Surveillance Measure (LTASM) - Stage I')] },
  shortterm: { data: [row('ACS', 'INE366C01021', 'Short Term Additional Surveillance Measure (STASM) - Stage I')] },
})
const gsm = JSON.stringify([row('DUAL', 'INE000A01011', 'Graded Surveillance Measure - Stage IV')])
const index = 'Index Name,Index Date,P/E,P/B\nNifty 50,24-12-2026,20.59,3.1\nNifty Bank,24-12-2026,13.92,1.9'
const companies = ['SYMBOL,SYMBOL P/E,ADJUSTED P/E', 'TCS,17.44,16.47', 'LOSS,,', ...Array.from({ length: 600 }, (_, at) => `CO${at},10,12`)].join('\n')
// Christmas Day, a market holiday: the index file exists only for the day before.
const now = () => Date.parse('2026-12-25T20:00:00+05:30')
const request = () => new Request('https://example.com/api/healthReference')

function feeds(overrides: Record<string, string | null> = {}) {
  const files: Record<string, string | null> = {
    'https://www.nseindia.com/api/reportASM': asm, 'https://www.nseindia.com/api/reportGSM': gsm,
    'https://nsearchives.nseindia.com/content/indices/ind_close_all_24122026.csv': index,
    'https://nsearchives.nseindia.com/content/equities/peDetail/PE_241226.csv': companies, ...overrides,
  }
  return vi.fn(async (url: string | URL | Request) => files[String(url)] == null ? new Response('', { status: 404 }) : new Response(files[String(url)])) as unknown as typeof fetch
}

it('reads NSE wording into a level and a short label', () => {
  expect(surveillanceStatus('Long Term Additional Surveillance Measure (LTASM) - Stage I')).toEqual({ level: 'watch', label: 'Long-term surveillance, stage 1' })
  expect(surveillanceStatus('Long Term Additional Surveillance Measure (LTASM) - Stage IV').level).toBe('high')
  expect(surveillanceStatus('Short Term Additional Surveillance Measure (STASM) - Stage II').level).toBe('high')
  expect(surveillanceStatus('Insolvency and Bankruptcy Code (IBC) - Receipt of Disclosure or Recommenced scrip and GSM stage 0')).toEqual({ level: 'high', label: 'Insolvency case' })
  expect(surveillanceStatus('ESM Stage I and GSM Stage 0')).toEqual({ level: 'watch', label: 'Small-company surveillance, stage 1' })
  expect(surveillanceStatus('Shortlisted under Graded Surveillance Measure').level).toBe('watch')
})

it('keeps the most serious entry for a company on several lists', () => {
  expect(parseSurveillance(asm, gsm).find((flag) => flag.symbol === 'DUAL')).toMatchObject({ level: 'high', label: 'Graded surveillance, stage 4' })
  expect(() => parseSurveillance(asm, '[]')).toThrow()
})

it('answers with one public reference from the latest trading day', async () => {
  const fetcher = feeds()
  const handler = createHealthReferenceHandler({ fetcher, now })
  const response = await handler(request())
  const reference = parseHealthReference(await response.json())
  expect(response.headers.get('Vercel-CDN-Cache-Control')).toContain(`s-maxage=${HEALTH_REFERENCE_TTL / 1000}`)
  expect(reference.earnings).toMatchObject({ asOf: '2026-12-24', index: 20.59, companies: { TCS: 16.47 } })
  expect(reference.earnings!.companies).not.toHaveProperty('LOSS')
  expect(reference.flags).toHaveLength(3)
  const calls = vi.mocked(fetcher).mock.calls.length
  await handler(request())
  expect(fetcher).toHaveBeenCalledTimes(calls)
})

it('says a list is missing instead of reporting no flags, and keeps that answer briefly', async () => {
  const response = await createHealthReferenceHandler({ fetcher: feeds({ 'https://www.nseindia.com/api/reportGSM': '<html>' }), now })(request())
  expect(response.headers.get('Vercel-CDN-Cache-Control')).toContain('s-maxage=300')
  expect(await response.json()).toMatchObject({ flags: null, earnings: { index: 20.59 } })
  const none = await createHealthReferenceHandler({ fetcher: vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch, now })(request())
  expect(none.status).toBe(502)
})

it('rejects parameters, other methods and changed files', async () => {
  const handler = createHealthReferenceHandler({ fetcher: feeds(), now })
  expect((await handler(new Request('https://example.com/api/healthReference?symbols=TCS'))).status).toBe(400)
  expect((await handler(new Request('https://example.com/api/healthReference', { method: 'POST' }))).status).toBe(405)
  expect(() => parseIndexEarnings('Index Name,P/B\nNifty 50,3.1')).toThrow()
  expect(() => parseHealthReference({ flags: null, earnings: null })).toThrow()
})
