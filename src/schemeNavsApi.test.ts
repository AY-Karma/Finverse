import { expect, it, vi } from 'vitest'
import { createSchemeNavsHandler, parseNavReport } from '../api/schemeNavs'

const header = 'Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Date'
const row = (code: number, nav: string, date: string) => `${code};Example Fund;Direct Plan;Growth;INF000A01011;;${nav};${date}`
const report = [header, '', 'Open Ended Schemes ( Equity Scheme - Flexi Cap Fund )', '', 'Example Mutual Fund',
  row(122639, '95.6164', '29-Dec-2026'), row(122639, '96.0388', '28-Dec-2026'), row(12263, '11', '28-Dec-2026'), row(122639, 'N.A.', '30-Dec-2026')].join('\r\n')
const now = () => Date.parse('2026-12-30T00:30:00+05:30')
const request = (query: string) => new Request(`https://example.com/api/schemeNavs?${query}`)

it('reads only the exact scheme and drops unusable NAVs', () => {
  expect([...parseNavReport(report, (code) => code === '122639')]).toEqual([['122639', [{ date: '2026-12-28', close: 96.0388 }, { date: '2026-12-29', close: 95.6164 }]]])
  expect([...parseNavReport(report).keys()]).toEqual(['122639', '12263'])
  expect(() => parseNavReport('<html>Server busy</html>')).toThrow()
})

it('asks AMFI for one week at most, ending today in India, and shares the answer', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(report))
  const handler = createSchemeNavsHandler({ fetcher, now })
  const response = await handler(request('code=122639&from=2026-12-28'))
  expect((await response.json()).points).toHaveLength(2)
  expect(response.headers.get('Vercel-CDN-Cache-Control')).toContain('s-maxage=600')
  expect(String(fetcher.mock.calls[0][0])).toContain('frmdt=28-Dec-2026&todt=30-Dec-2026')
  await handler(request('code=122639&from=2026-12-28'))
  expect(fetcher).toHaveBeenCalledTimes(1)
  await handler(request('code=122639&from=2026-11-30'))
  expect(String(fetcher.mock.calls[1][0])).toContain('frmdt=30-Nov-2026&todt=06-Dec-2026')
})

it('rejects bad requests without reaching AMFI, and reports an AMFI failure', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }))
  const handler = createSchemeNavsHandler({ fetcher, now })
  for (const query of ['', 'codes=', 'codes=1,x', `codes=${Array.from({ length: 101 }, (_, at) => at + 1)}`, 'code=0&from=2026-12-28', 'code=1;2&from=2026-12-28', 'code=1&from=2026-02-31', 'code=1&from=2026-12-31']) {
    expect((await handler(request(query))).status).toBe(400)
  }
  expect(fetcher).not.toHaveBeenCalled()
  expect((await handler(request('code=1&from=2026-12-28'))).status).toBe(502)
})

it('gives the last two NAVs of each requested fund from one shared AMFI read', async () => {
  const older = `${report}\r\n${row(122639, '95.6431', '24-Dec-2026')}`
  const fetcher = vi.fn<typeof fetch>(async () => new Response(older))
  const handler = createSchemeNavsHandler({ fetcher, now })
  expect(await (await handler(request('codes=122639,555'))).json()).toEqual({ navs: { 122639: [{ date: '2026-12-28', close: 96.0388 }, { date: '2026-12-29', close: 95.6164 }] } })
  expect(await (await handler(request('codes=12263'))).json()).toEqual({ navs: { 12263: [{ date: '2026-12-28', close: 11 }] } })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(String(fetcher.mock.calls[0][0])).toContain('frmdt=23-Dec-2026&todt=30-Dec-2026')
})

it('keeps the shared copy for an hour in the daytime, when few NAVs arrive', async () => {
  let time = Date.parse('2026-12-30T14:00:00+05:30')
  const fetcher = vi.fn<typeof fetch>(async () => new Response(report))
  const handler = createSchemeNavsHandler({ fetcher, now: () => time })
  expect((await handler(request('codes=122639'))).headers.get('Vercel-CDN-Cache-Control')).toContain('s-maxage=3600')
  time += 59 * 60_000
  await handler(request('codes=12263'))
  expect(fetcher).toHaveBeenCalledTimes(1)
  time += 2 * 60_000
  await handler(request('codes=122639'))
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('reads AMFI again after a failure or once the shared copy expires', async () => {
  let time = now(), body = '<html>'
  const fetcher = vi.fn<typeof fetch>(async () => new Response(body))
  const handler = createSchemeNavsHandler({ fetcher, now: () => time })
  expect((await handler(request('codes=122639'))).status).toBe(502)
  body = report
  expect((await handler(request('codes=12263'))).status).toBe(200)
  time += 11 * 60_000
  expect((await handler(request('codes=122639'))).status).toBe(200)
  expect(fetcher).toHaveBeenCalledTimes(3)
})
