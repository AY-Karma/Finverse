import { parseParticipantFutures, type PositioningSession } from '../src/periodPositioning.js'
import { cdnCache, createRequestBudget } from './_requestBudget.js'
import { HEADERS, IST_OFFSET_MS, nseFile, yahooCloses } from './marketMood.js'

// FII and DII index-futures open interest for each session of a completed recap period, plus India VIX closes.
// Completed periods do not change, so successful responses are cached for a long time.
const POSITIONING_TTL_MS = 6 * 60 * 60_000
const DAY_MS = 86_400_000
const MAX_SPAN_DAYS = 35
const BASELINE_DAYS = 7
const NSE_CONCURRENCY = 6
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const validDate = (date: string | null): date is string => !!date && ISO_DATE.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date

/** Weekdays from a week before `from` through `through`, so the period has a baseline session. */
export function positioningDates(from: string, through: string): string[] {
  const dates: string[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`) - BASELINE_DAYS * DAY_MS; at <= Date.parse(`${through}T00:00:00Z`); at += DAY_MS) {
    const day = new Date(at)
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) dates.push(day.toISOString().slice(0, 10))
  }
  return dates
}

/** Run `load` over `items` with at most `limit` requests in flight, keeping input order. */
async function mapLimited<T, R>(items: T[], limit: number, load: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await load(items[index]) }
  }))
  return results
}

export function createWeekPositioningHandler(dependencies: { fetcher?: typeof fetch; now?: () => number } = {}) {
  const fetcher = dependencies.fetcher ?? fetch
  const now = dependencies.now ?? Date.now
  const budget = createRequestBudget(now)
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: HEADERS })
    const params = new URL(request.url).searchParams
    const from = params.get('from'), through = params.get('through')
    const today = new Date(now() + IST_OFFSET_MS).toISOString().slice(0, 10)
    if (!validDate(from) || !validDate(through) || from > through || through >= today
      || Date.parse(`${through}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > MAX_SPAN_DAYS * DAY_MS) {
      return Response.json({ error: 'Choose a completed period of up to five weeks.' }, { status: 400, headers: HEADERS })
    }
    return budget(`positioning:${from}:${through}`, POSITIONING_TTL_MS, async (signal) => {
      const dates = positioningDates(from, through)
      const [vix, sessions] = await Promise.all([
        yahooCloses('^INDIAVIX', fetcher, signal),
        mapLimited(dates, NSE_CONCURRENCY, async (date): Promise<PositioningSession | null> => {
          const csv = await nseFile(`https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(0, 4)}.csv`, fetcher, signal, 64 * 1024)
          const parsed = csv ? parseParticipantFutures(csv) : null
          return parsed ? { date, ...parsed } : null
        }),
      ])
      const available = sessions.filter((session) => session !== null)
      if (!available.some((session) => session.date >= from)) return Response.json({ error: 'Participant positions are temporarily unavailable.' }, { status: 502, headers: HEADERS })
      const yearStart = new Date(Date.parse(`${through}T00:00:00Z`) - 365 * DAY_MS).toISOString().slice(0, 10)
      const year = vix.filter((point) => point.date >= yearStart && point.date <= through).map((point) => point.close)
      return Response.json({
        from, through, sessions: available,
        vix: vix.filter((point) => point.date >= dates[0] && point.date <= through),
        ...(year.length ? { vixYear: { low: Math.min(...year), high: Math.max(...year) } } : {}),
      }, { headers: { ...HEADERS, 'Cache-Control': 'public, max-age=3600', ...cdnCache(POSITIONING_TTL_MS / 1000, 86_400) } })
    }, request)
  }
}

export const handleWeekPositioningRequest = createWeekPositioningHandler()
export default { fetch: handleWeekPositioningRequest }
