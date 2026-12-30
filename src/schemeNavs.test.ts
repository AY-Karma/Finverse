// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchLiveQuotes, fetchNavByCode, fetchSchemeNavs } from './live'
import { navUpdateNeeded, savedNavCheck } from './navChecks'
import { settleSipPlan, type SipPlan } from './sipPlans'
import type { Position } from './types'
import { quoteKey } from './valuation'

const at = (time: string) => vi.setSystemTime(new Date(`${time}+05:30`))
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at('2026-12-30T12:00:00') })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

const mfapi = { data: [{ date: '24-12-2026', nav: '95.6431' }] }
function sources(amfi: () => Response, backup: () => Response = () => Response.json(mfapi)) {
  const fetcher = vi.fn<typeof fetch>(async (url) => String(url).startsWith('/api/schemeNavs') ? amfi() : backup())
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const load = () => fetchSchemeNavs(122639, '2026-12-28', '2026-12-30')

it('settles a SIP from AMFI while MFAPI still lags, without asking MFAPI', async () => {
  const fetcher = sources(() => Response.json({ points: [{ date: '2026-12-28', close: 96.0388 }, { date: '2026-12-29', close: 95.6164 }] }))
  const navs = await load()
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual(['/api/schemeNavs?code=122639&from=2026-12-28'])
  const plan: SipPlan = { id: 'p', schemeCode: 122639, schemeName: 'Fund', amount: 5000, day: 28, start: '2026-12-28', provider: 'groww', method: 'Provider AutoPay', paused: false }
  expect(settleSipPlan(plan, '2026-12-30', navs!).instalments?.[0]).toMatchObject({ navDate: '2026-12-28', nav: 96.0388 })
})

it.each([
  ['is down', () => new Response('', { status: 502 })],
  ['has no NAV yet', () => Response.json({ points: [] })],
  ['sends an unreadable answer', () => new Response('<html>')],
])('falls back to MFAPI when AMFI %s', async (_label, amfi) => {
  sources(amfi)
  expect(await load()).toEqual([{ date: '2026-12-24', close: 95.6431 }])
})

it('returns null only when neither source answers', async () => {
  const down = () => new Response('', { status: 503 })
  sources(down, down)
  expect(await load()).toBeNull()
  localStorage.clear()
  sources(() => Response.json({ points: [] }), down)
  expect(await load()).toEqual([])
})

const fund = (code: number): Position => ({ id: String(code), ticker: '', name: 'Fund Direct Growth', type: 'mutual-fund', quantity: 1, buyPrice: 1, invested: 1, lastPrice: null, mfScheme: { code, name: 'Fund Direct Growth', source: 'confirmed' } })
const latest = [{ date: '2026-12-28', close: 100 }, { date: '2026-12-29', close: 98 }]

it('prices every fund from one AMFI request and asks MFAPI only for those it lacks', async () => {
  const fetcher = sources(() => Response.json({ navs: { 1: latest, 2: latest.slice(1) } }))
  const result = await fetchLiveQuotes([fund(1), fund(2), fund(3)], {})
  expect(result).toMatchObject({ updated: 3, failed: 0 })
  expect(result.quotes[quoteKey(fund(1))]).toMatchObject({ price: 98, change: -2, changePct: -2, at: Date.parse('2026-12-29T00:00:00+05:30'), source: 'nav' })
  expect(result.quotes[quoteKey(fund(2))]).not.toHaveProperty('change')
  expect(result.quotes[quoteKey(fund(3))]).toMatchObject({ price: 95.6431 })
  const urls = fetcher.mock.calls.map(([url]) => String(url))
  expect(urls[0]).toBe('/api/schemeNavs?codes=1,2,3')
  expect(urls.slice(1)).toEqual([expect.stringContaining('/mf/3?')])
})

it('keeps a newer saved NAV when only the lagging backup answers', async () => {
  sources(() => new Response('', { status: 502 }))
  const saved = { price: 98, at: Date.parse('2026-12-29T00:00:00+05:30'), source: 'nav' as const }
  expect((await fetchLiveQuotes([fund(1)], { [quoteKey(fund(1))]: saved })).quotes[quoteKey(fund(1))]).toEqual(saved)
})

it('prices a watched fund from AMFI, then MFAPI', async () => {
  sources(() => Response.json({ navs: { 1: latest } }))
  expect(await fetchNavByCode(1)).toMatchObject({ price: 98, change: -2 })
  localStorage.clear()
  sources(() => Response.json({ navs: {} }))
  expect(await fetchNavByCode(1)).toMatchObject({ price: 95.6431 })
})

it('asks for holdings and watched funds together, and never twice for what it holds', async () => {
  const fetcher = sources(() => Response.json({ navs: { 1: latest, 2: latest } }))
  await Promise.all([fetchLiveQuotes([fund(1)], {}), fetchNavByCode(2), fetchNavByCode(1)])
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual(['/api/schemeNavs?codes=1,2'])
  at('2026-12-30T23:16:00')
  expect(await fetchLiveQuotes([fund(1)], {})).toMatchObject({ skipped: 1, quotes: { [quoteKey(fund(1))]: { price: 98 } } })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('makes no request over a weekend or holiday once the last business day is held', async () => {
  at('2026-12-24T23:20:00')
  const fetcher = sources(() => Response.json({ navs: { 1: [{ date: '2026-12-24', close: 100 }] } }))
  await fetchNavByCode(1)
  for (const time of ['2026-12-25T10:07:00', '2026-12-26T23:17:00', '2026-12-27T14:07:00', '2026-12-28T21:07:00']) { at(time); await fetchNavByCode(1) }
  expect(fetcher).toHaveBeenCalledTimes(1)
  at('2026-12-28T23:17:00')
  await fetchNavByCode(1)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('looks for a late NAV once per check time and stops when it arrives', async () => {
  let navs = latest.slice(0, 1)
  const fetcher = sources(() => Response.json({ navs: { 1: navs } }))
  for (const [time, requests] of [['12:00', 1], ['13:30', 1], ['14:07', 2], ['14:08', 2]] as const) {
    at(`2026-12-30T${time}:00`)
    await fetchNavByCode(1)
    expect(fetcher).toHaveBeenCalledTimes(requests)
  }
  navs = latest
  at('2026-12-30T18:07:00')
  expect(await fetchNavByCode(1)).toMatchObject({ price: 98 })
  at('2026-12-30T21:07:00')
  await fetchNavByCode(1)
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('tries both sources once when they are down, then waits for the next check time with the held NAV', async () => {
  sources(() => Response.json({ navs: { 1: latest.slice(0, 1) } }))
  await fetchNavByCode(1)
  at('2026-12-30T14:07:00')
  const down = () => new Response('', { status: 503 })
  const fetcher = sources(down, down)
  expect(await fetchLiveQuotes([fund(1)], {})).toMatchObject({ failed: 1, quotes: { [quoteKey(fund(1))]: { price: 100 } } })
  const asked = fetcher.mock.calls.length
  at('2026-12-30T18:06:00')
  expect(await fetchLiveQuotes([fund(1)], {})).toMatchObject({ failed: 1 })
  expect(fetcher).toHaveBeenCalledTimes(asked)
  at('2026-12-30T18:07:00')
  await fetchNavByCode(1)
  expect(fetcher.mock.calls.length).toBeGreaterThan(asked)
})

it('stamps a check with its start, so one running across 11:17 pm does not replace that check', async () => {
  at('2026-12-30T23:16:59')
  sources(() => { at('2026-12-30T23:17:04'); return Response.json({ navs: { 1: latest } }) })
  await fetchNavByCode(1)
  expect(navUpdateNeeded(1, Date.now())).toBe(true)
})

it('finishes a shared lookup for others when one caller leaves', async () => {
  sources(() => Response.json({ navs: { 1: latest } }))
  const controller = new AbortController()
  const leaving = fetchNavByCode(1, controller.signal)
  const staying = fetchNavByCode(1)
  controller.abort(new Error('left'))
  await expect(leaving).rejects.toThrow('left')
  expect(await staying).toMatchObject({ price: 98 })
  expect(savedNavCheck(1)?.points).toEqual(latest)
})

it('still prices funds, without repeat requests, when storage is blocked or damaged', async () => {
  localStorage.setItem('finverse:nav-checks:v1', '{broken')
  const fetcher = sources(() => Response.json({ navs: { 1: latest } }))
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
  expect(await fetchNavByCode(1)).toMatchObject({ price: 98 })
  expect(await fetchNavByCode(1)).toMatchObject({ price: 98 })
  expect(fetcher).toHaveBeenCalledTimes(1)
  blocked.mockRestore()
  await fetchNavByCode(2)
  expect(savedNavCheck(1)?.points).toEqual(latest)
})

it('shares one SIP lookup between screens and reuses its answer until the next check time', async () => {
  const fetcher = sources(() => Response.json({ points: latest }))
  await Promise.all([load(), load()])
  expect(await load()).toEqual(latest)
  expect(fetcher).toHaveBeenCalledTimes(1)
  at('2026-12-30T14:07:00')
  await load()
  expect(fetcher).toHaveBeenCalledTimes(2)
})
