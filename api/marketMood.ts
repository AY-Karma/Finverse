import {
  breadthComponent, combineMood, fiiComponent, momentumComponent, safeHavenComponent, volatilityComponent, type ClosePoint,
} from '../src/marketMood.js'
import { cdnCache, createRequestBudget, readBoundedText } from './_requestBudget.js'

// Public end-of-day inputs only: Yahoo daily closes for India VIX, NIFTY 50 and a gold ETF, plus NSE's archived
// session report (advances and declines) and participant-wise open interest (FII index futures).
const MOOD_TTL_MS = 30 * 60_000
export const IST_OFFSET_MS = 330 * 60_000
const BREADTH_SESSIONS = 5
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36'
export const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }

type YahooChart = { chart?: { result?: { timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }[] } }

export async function yahooCloses(symbol: string, fetcher: typeof fetch, signal: AbortSignal): Promise<ClosePoint[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d`
  try {
    const response = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
    if (!response.ok) return []
    const result = (JSON.parse(await readBoundedText(response, 2 * 1024 * 1024, signal)) as YahooChart).chart?.result?.[0]
    const times = result?.timestamp ?? [], closes = result?.indicators?.quote?.[0]?.close ?? []
    const byDate = new Map<string, number>()
    times.forEach((time, index) => {
      const close = closes[index]
      // Yahoo stamps NSE sessions at the open; shift to IST before taking the date.
      if (typeof close === 'number' && Number.isFinite(close) && close > 0) byDate.set(new Date(time * 1000 + IST_OFFSET_MS).toISOString().slice(0, 10), close)
    })
    return [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date))
  } catch { return [] }
}

/** Recent weekday dates in IST, newest first, as NSE file stamps (DDMMYYYY) and ISO dates. */
export function sessionCandidates(now: number, count: number): { stamp: string; date: string }[] {
  const ist = new Date(now + IST_OFFSET_MS)
  // Reports for a session appear in the evening; before then start from the previous day.
  const first = ist.getUTCHours() * 60 + ist.getUTCMinutes() >= 18 * 60 ? 0 : 1
  const out: { stamp: string; date: string }[] = []
  for (let offset = first; out.length < count && offset < count * 2 + 6; offset += 1) {
    const day = new Date(ist)
    day.setUTCDate(day.getUTCDate() - offset)
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue
    const date = day.toISOString().slice(0, 10)
    out.push({ stamp: `${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(0, 4)}`, date })
  }
  return out
}

export async function nseFile(url: string, fetcher: typeof fetch, signal: AbortSignal, maximumBytes: number): Promise<string | null> {
  try {
    const response = await fetcher(url, { headers: { Accept: 'text/csv', 'User-Agent': USER_AGENT }, signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]) })
    return response.ok ? await readBoundedText(response, maximumBytes, signal) : null
  } catch { return null }
}

const cells = (line: string) => line.split(',').map((cell) => cell.trim().replace(/^"+|"+$/g, ''))

/** Advances and declines among EQ-series stocks in one NSE session report. */
export function parseBreadth(csv: string): { advances: number; declines: number } | null {
  const [header, ...rows] = csv.split(/\r?\n/)
  const columns = cells(header ?? '').map((name) => name.toUpperCase())
  const series = columns.indexOf('SERIES'), close = columns.indexOf('CLOSE_PRICE'), previous = columns.indexOf('PREV_CLOSE')
  if (series < 0 || close < 0 || previous < 0) return null
  let advances = 0, declines = 0
  for (const row of rows) {
    const values = cells(row)
    if (values[series] !== 'EQ') continue
    const now = Number(values[close]), before = Number(values[previous])
    if (!(now > 0) || !(before > 0)) continue
    if (now > before) advances += 1
    else if (now < before) declines += 1
  }
  return advances + declines > 0 ? { advances, declines } : null
}

/** FII index-futures long and short contracts from NSE's participant-wise open interest report. */
export function parseFiiFutures(csv: string): { long: number; short: number } | null {
  const lines = csv.split(/\r?\n/).map(cells)
  const header = lines.find((line) => line.includes('Future Index Long'))
  const row = lines.find((line) => line[0]?.toUpperCase() === 'FII')
  if (!header || !row) return null
  const long = Number(row[header.indexOf('Future Index Long')]), short = Number(row[header.indexOf('Future Index Short')])
  return Number.isFinite(long) && Number.isFinite(short) ? { long, short } : null
}

export function createMarketMoodHandler(dependencies: { fetcher?: typeof fetch; now?: () => number } = {}) {
  const fetcher = dependencies.fetcher ?? fetch
  const now = dependencies.now ?? Date.now
  const budget = createRequestBudget(now)
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: HEADERS })
    return budget('market-mood', MOOD_TTL_MS, async (signal) => {
      const candidates = sessionCandidates(now(), BREADTH_SESSIONS + 3)
      const [vix, nifty, gold, reports, interest] = await Promise.all([
        yahooCloses('^INDIAVIX', fetcher, signal),
        yahooCloses('^NSEI', fetcher, signal),
        yahooCloses('GOLDBEES.NS', fetcher, signal),
        Promise.all(candidates.map(async (candidate) => {
          const csv = await nseFile(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${candidate.stamp}.csv`, fetcher, signal, 8 * 1024 * 1024)
          const breadth = csv ? parseBreadth(csv) : null
          return breadth ? { date: candidate.date, ...breadth } : null
        })),
        (async () => {
          for (const candidate of candidates.slice(0, 4)) {
            const csv = await nseFile(`https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${candidate.stamp}.csv`, fetcher, signal, 64 * 1024)
            const position = csv ? parseFiiFutures(csv) : null
            if (position) return { date: candidate.date, ...position }
          }
          return null
        })(),
      ])
      const sessions = reports.filter((report) => report !== null).slice(0, BREADTH_SESSIONS)
      const payload = combineMood([
        volatilityComponent(vix),
        momentumComponent(nifty),
        breadthComponent(sessions),
        safeHavenComponent(nifty, gold),
        fiiComponent(interest),
      ], vix, new Date(now()).toISOString())
      if (payload.score === null) return Response.json({ error: 'Market mood inputs are temporarily unavailable.' }, { status: 502, headers: HEADERS })
      return Response.json(payload, { headers: { ...HEADERS, 'Cache-Control': 'public, max-age=300', ...cdnCache(MOOD_TTL_MS / 1000, 3600) } })
    }, request)
  }
}

export const handleMarketMoodRequest = createMarketMoodHandler()
export default { fetch: handleMarketMoodRequest }
