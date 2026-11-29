import { describe, expect, it, vi } from 'vitest'
import { createMarketMoodHandler, parseBreadth, parseFiiFutures, sessionCandidates } from '../api/marketMood'

const NOW = Date.parse('2026-11-28T12:00:00Z') // Saturday evening in IST

const BHAV = `SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER
UP, EQ, 27-Nov-2026, 100, 100, 110, 99, 105, 105, 104, 1, 1, 1, 1, 1
DOWN, EQ, 27-Nov-2026, 100, 100, 101, 90, 95, 95, 96, 1, 1, 1, 1, 1
FLAT, EQ, 27-Nov-2026, 100, 100, 101, 99, 100, 100, 100, 1, 1, 1, 1, 1
BOND, BE, 27-Nov-2026, 100, 100, 101, 99, 120, 120, 100, 1, 1, 1, -, -`

const OI = `""Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Nov 27, 2026"",,,
Client Type,Future Index Long,Future Index Short,Future Stock Long
Client,100,200,5
FII,44,156,9
TOTAL,300,300,30`

function yahoo(closes: number[]) {
  const start = Date.parse('2024-12-02T03:45:00Z') / 1000
  return Response.json({ chart: { result: [{ timestamp: closes.map((_, index) => start + index * 86_400), indicators: { quote: [{ close: closes }] } }] } })
}

describe('market mood API', () => {
  it('reads advances, declines and FII index futures from NSE reports', () => {
    expect(parseBreadth(BHAV)).toEqual({ advances: 1, declines: 1 })
    expect(parseFiiFutures(OI)).toEqual({ long: 44, short: 156 })
    expect(parseBreadth('nothing,useful')).toBeNull()
  })

  it('looks back over weekdays only, starting with the last published session', () => {
    expect(sessionCandidates(NOW, 3)).toEqual([
      { stamp: '27112026', date: '2026-11-27' }, { stamp: '26112026', date: '2026-11-26' }, { stamp: '25112026', date: '2026-11-25' },
    ])
  })

  it('combines every available input and leaves unreadable ones out', async () => {
    const closes = Array.from({ length: 450 }, (_, index) => 100 + index)
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('INDIAVIX')) return yahoo(closes.map((value) => 30 - value / 100))
      if (url.includes('NSEI') || url.includes('GOLDBEES')) return yahoo(closes)
      if (url.includes('sec_bhavdata_full_27112026')) return new Response(BHAV)
      if (url.includes('fao_participant_oi_27112026')) return new Response(OI)
      return new Response('', { status: 404 })
    })
    const response = await createMarketMoodHandler({ fetcher: fetcher as typeof fetch, now: () => NOW })(new Request('http://localhost/api/marketMood'))
    expect(response.status).toBe(200)
    const mood = await response.json()
    expect(mood.components.map((component: { id: string; score: number | null }) => [component.id, component.score])).toEqual([
      ['volatility', 100], ['momentum', expect.any(Number)], ['breadth', 50], ['safe-haven', expect.any(Number)], ['fii-futures', 22],
    ])
    expect(mood.score).toBeGreaterThanOrEqual(0)
    expect(mood.asOf).toBe('2026-11-27')
  })

  it('reports failure instead of a score when no input can be read', async () => {
    const response = await createMarketMoodHandler({ fetcher: (async () => new Response('', { status: 503 })) as typeof fetch, now: () => NOW })(new Request('http://localhost/api/marketMood'))
    expect(response.status).toBe(502)
  })
})
