import { describe, expect, it, vi } from 'vitest'
import { createWeekPositioningHandler, positioningDates } from '../api/weekPositioning'

const NOW = Date.parse('2026-11-28T12:00:00Z')
const oi = (fii: number) => `Client Type,Future Index Long,Future Index Short\nDII,60,40\nFII,${fii},${100 - fii}\nTOTAL,1,1`

describe('week positioning API', () => {
  it('covers a baseline week before the period on weekdays only', () => {
    expect(positioningDates('2026-11-23', '2026-11-27')).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'])
  })

  it('rejects incomplete or oversized periods', async () => {
    const handler = createWeekPositioningHandler({ fetcher: vi.fn(), now: () => NOW })
    for (const query of ['from=2026-11-23&through=2026-11-28', 'from=2026-09-01&through=2026-11-27', 'from=2026-11-27&through=2026-11-23', 'from=bad&through=2026-11-27']) {
      expect((await handler(new Request(`http://localhost/api/weekPositioning?${query}`))).status).toBe(400)
    }
  })

  it('returns sessions with published reports and India VIX closes', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('INDIAVIX')) return Response.json({ chart: { result: [{ timestamp: [Date.parse('2026-11-20T03:45:00Z') / 1000, Date.parse('2026-11-27T03:45:00Z') / 1000], indicators: { quote: [{ close: [15, 16.5] }] } }] } })
      if (url.includes('fao_participant_oi_27112026')) return new Response(oi(22))
      if (url.includes('fao_participant_oi_20112026')) return new Response(oi(30))
      return new Response('missing', { status: 404 })
    })
    const response = await createWeekPositioningHandler({ fetcher: fetcher as typeof fetch, now: () => NOW })(new Request('http://localhost/api/weekPositioning?from=2026-11-23&through=2026-11-27'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.sessions.map((session: { date: string }) => session.date)).toEqual(['2026-11-20', '2026-11-27'])
    expect(body.sessions[1].fii).toEqual({ long: 22, short: 78 })
    expect(body.vix).toEqual([{ date: '2026-11-20', close: 15 }, { date: '2026-11-27', close: 16.5 }])
  })
})
