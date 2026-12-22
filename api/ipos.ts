import type { IpoFeed, IpoIssue } from '../src/ipoProtocol.js'
import { fetchNseIpos } from './_nseIpos.js'
import { cdnCache, createRequestBudget } from './_requestBudget.js'

const SOURCE = { name: 'NSE', url: 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo', updatedAt: null }
const CACHE_MS = 60 * 60_000
const RETRY_MS = 60_000
/** A list still missing lot sizes is useful, but should pick them up sooner. */
const PARTIAL_MS = 10 * 60_000
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
interface Dependencies { fetcher: typeof fetch; now: () => number }

/** The feed carries at most 200 issues, so current ones must never be the ones dropped. */
function newestFirst(issues: IpoIssue[]): IpoIssue[] {
  const live = (issue: IpoIssue) => issue.status === 'OPEN' || issue.status === 'UPCOMING' ? 1 : 0
  return [...issues].sort((a, b) => live(b) - live(a) || (b.openDate ?? '').localeCompare(a.openDate ?? '')).slice(0, 200)
}

/** IPO discovery from NSE's public issue lists. Grey-market premiums are not collected; the app links to sites that report them. */
export function createIpoHandler(dependencies: Partial<Dependencies> = {}) {
  const fetcher = dependencies.fetcher ?? fetch, now = dependencies.now ?? Date.now
  const budget = createRequestBudget(now)
  const lots = new Map<string, number>()
  let core: { issues: IpoIssue[]; at: number; expiresAt: number } | null = null
  let ttl = CACHE_MS

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { ...HEADERS, Allow: 'GET' } })
    if ([...new URL(request.url).searchParams].length) return Response.json({ error: 'IPO discovery does not accept portfolio data or query parameters.' }, { status: 400, headers: HEADERS })
    return budget('ipos', () => ttl, async (signal) => {
      const at = now()
      let refreshFailed = false
      if (!core || at >= core.expiresAt) {
        try {
          const { issues, lotsMissing } = await fetchNseIpos(fetcher, at, signal, lots)
          if (!issues.length && core?.issues.length) throw new Error('NSE returned an unexpectedly empty list.')
          core = { issues: newestFirst(issues), at, expiresAt: at + (lotsMissing ? PARTIAL_MS : CACHE_MS) }
        } catch { refreshFailed = true }
      }
      ttl = refreshFailed || !core ? RETRY_MS : core.expiresAt - at
      if (!core) return Response.json({ error: 'IPO details are unavailable. Try again shortly.' }, { status: 502, headers: HEADERS })
      const payload: IpoFeed = {
        issues: core.issues, fetchedAt: core.at, sources: [SOURCE], stale: refreshFailed,
        warnings: refreshFailed ? ['IPO details could not be refreshed. Showing the last available data when possible.'] : [],
      }
      // Share fully refreshed feeds for the rest of their source lifetime, and a retained feed only until the next retry.
      return Response.json(payload, { headers: { ...HEADERS, ...cdnCache(ttl / 1000) } })
    })
  }
}

export const handleIpoRequest = createIpoHandler()

export default { fetch: handleIpoRequest }
