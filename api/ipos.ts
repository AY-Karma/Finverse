import { isIpoDate, type IpoBoard, type IpoFeed, type IpoGmp, type IpoIssue, type IpoStatus } from '../src/ipoProtocol.js'
import { isIpoGmpHistorySlug, type IpoGmpHistoryResponse, type IpoGmpPoint } from '../src/ipoGmpHistoryProtocol.js'
import { fetchIpoGuru } from './_ipoGuru.js'
import { fetchNseIpos, istDay, normalizeIpoName, type NseIpoDirectory } from './_nseIpos.js'
import { cdnCache, createRequestBudget, readBoundedText } from './_requestBudget.js'

const CORE_URL = 'https://www.xflot.com/api/public/market/ipos?limit=200'
const NSE_SOURCE = { name: 'NSE', url: 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo', updatedAt: null }
const IPO_GURU_SOURCE = { name: 'IPO Guru', url: 'https://www.ipoguru.in/', updatedAt: null }
const XFLOT_SOURCE = { name: 'Xflot', url: 'https://www.xflot.com/api-docs', updatedAt: null }
const CACHE_MS = 60 * 60_000
const RETRY_MS = 60_000
/** A list missing one of its sources is still useful, but should pick that source up sooner. */
const PARTIAL_MS = 10 * 60_000
const MAX_BYTES = 2 * 1024 * 1024
const MAX_REPORTS = 3660
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
type Row = Record<string, unknown>
interface Dependencies { fetcher: typeof fetch; now: () => number; ipoGuruKey: string }
interface IpoDirectory { issues: IpoIssue[]; warnings: string[]; disclaimer?: string }

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && !/^-?\d+(?:\.\d+)?$/.test(value.trim())) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
function positive(value: unknown): number | null { const parsed = number(value); return parsed !== null && parsed > 0 ? parsed : null }
function text(value: unknown): string { return typeof value === 'string' ? value.trim().slice(0, 200) : '' }
function date(value: unknown): string | null { const parsed = text(value).slice(0, 10); return isIpoDate(parsed) ? parsed : null }

function status(row: Row, at: number): IpoStatus | null {
  const known = text(row.status)
  if (!['OPEN', 'UPCOMING', 'CLOSED', 'LISTED'].includes(known)) return null
  const day = istDay(at), listing = date(row.listingDate), open = date(row.openDate), close = date(row.closeDate)
  if (listing && listing <= day || known === 'LISTED') return 'LISTED'
  if (open && open > day) return 'UPCOMING'
  if (close && close < day) return 'CLOSED'
  if (open && close && open <= day && close >= day) return 'OPEN'
  return known as IpoStatus
}

function consolidateOffers(issues: IpoIssue[], warnings: string[]): IpoIssue[] {
  const offers = new Map<string, IpoIssue[]>()
  for (const issue of issues) {
    const key = issue.openDate && issue.closeDate
      ? [normalizeIpoName(issue.name), issue.board, issue.openDate, issue.closeDate].join('|') : issue.id
    offers.set(key, [...offers.get(key) ?? [], issue])
  }
  const facts = ['listingDate', 'allotmentDate', 'priceMin', 'priceMax', 'lotSize'] as const
  const result: IpoIssue[] = []
  let conflicts = 0
  let quoteConflicts = 0
  for (const group of offers.values()) {
    if (facts.some((field) => new Set(group.map((issue) => issue[field]).filter((value) => value !== null)).size > 1)) {
      conflicts += 1
      continue
    }
    const completeness = (issue: IpoIssue) => facts.filter((field) => issue[field] !== null).length
    const sorted = [...group].sort((a, b) => completeness(b) - completeness(a) || a.id.localeCompare(b.id))
    const merged = { ...sorted[0] }
    for (const issue of sorted) {
      merged.listingDate ??= issue.listingDate
      merged.allotmentDate ??= issue.allotmentDate
      merged.priceMin ??= issue.priceMin
      merged.priceMax ??= issue.priceMax
      merged.lotSize ??= issue.lotSize
    }
    if (group.some((issue) => issue.status === 'LISTED')) merged.status = 'LISTED'
    const quotes = group.flatMap((issue) => issue.gmp ? [issue.gmp] : [])
    merged.gmp = quotes.length && quotes.every((quote) => quote.amount === quotes[0].amount && quote.percent === quotes[0].percent) ? quotes[0] : null
    if (quotes.length && !merged.gmp) quoteConflicts += 1
    result.push(merged)
  }
  if (conflicts) warnings.push(`Omitted ${conflicts} ${conflicts === 1 ? 'offer' : 'offers'} with conflicting issue details.`)
  if (quoteConflicts) warnings.push(`Omitted conflicting GMP reports for ${quoteConflicts} ${quoteConflicts === 1 ? 'offer' : 'offers'}.`)
  return result
}

export function parseIpoDirectory(value: unknown, at: number, warnings: string[] = []): IpoIssue[] {
  if (!value || typeof value !== 'object' || !('ok' in value) || value.ok !== true || !('ipos' in value) || !Array.isArray(value.ipos) || value.ipos.length > 200) throw new Error('IPO directory format changed.')
  const issues: IpoIssue[] = []
  for (const input of value.ipos) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) continue
    const row = input as Row, name = text(row.name), slug = text(row.slug), board = text(row.board), state = status(row, at)
    if (!name || !/^[a-z0-9][a-z0-9-]{0,149}$/.test(slug) || !['MAINBOARD', 'SME'].includes(board) || !state) continue
    if (row.typeOfIssue && row.typeOfIssue !== 'IPO') continue
    const lot = positive(row.lotSize), low = positive(row.priceMin), high = positive(row.priceMax)
    if (low !== null && high !== null && low > high) continue
    const amount = row.gmpDisputed === true ? null : number(row.lastGmp)
    const sourceCount = number(row.gmpSources)
    issues.push({ id: `xflot:${slug}`, name, board: board as IpoBoard, status: state,
      openDate: date(row.openDate), closeDate: date(row.closeDate), listingDate: date(row.listingDate), allotmentDate: date(row.allotmentDate),
      priceMin: low, priceMax: high, lotSize: lot !== null && Number.isInteger(lot) ? lot : null,
      sourceUrl: `https://www.xflot.com/ipo/${slug}`,
      gmp: amount === null ? null : { amount, percent: number(row.lastGmpPct), source: 'Xflot', sourceUrl: `https://www.xflot.com/ipo/${slug}`,
        sourceUpdatedAt: null, observedAt: null, sources: sourceCount !== null && Number.isInteger(sourceCount) && sourceCount >= 0 ? sourceCount : null, rangeLow: null, rangeHigh: null },
    })
  }
  const grouped = new Map<string, IpoIssue[]>()
  for (const issue of issues) grouped.set(issue.id, [...grouped.get(issue.id) ?? [], issue])
  const unique: IpoIssue[] = []
  let conflicts = 0
  for (const group of grouped.values()) {
    if (group.every((issue) => JSON.stringify(issue) === JSON.stringify(group[0]))) unique.push(group[0])
    else conflicts += 1
  }
  if (conflicts) warnings.push(`Omitted ${conflicts} ${conflicts === 1 ? 'issue' : 'issues'} with conflicting source records.`)
  if (unique.length === 0 && value.ipos.length > 0) throw new Error('IPO directory identities changed.')
  return consolidateOffers(unique, warnings)
}

function parseDirectory(value: unknown, at: number): IpoDirectory {
  const warnings: string[] = []
  const issues = parseIpoDirectory(value, at, warnings)
  const rawDisclaimer = (value as Row).disclaimer
  if (rawDisclaimer !== undefined && (typeof rawDisclaimer !== 'string' || rawDisclaimer.trim().length === 0 || rawDisclaimer.length > 2000)) throw new Error('IPO source disclaimer format changed.')
  return { issues, warnings, ...(typeof rawDisclaimer === 'string' ? { disclaimer: rawDisclaimer } : {}) }
}

const DAY_MS = 86_400_000
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS

/** Adds what another source reports to issues already found, and any issue the better sources have never listed. */
export function mergeIpoSources(base: NseIpoDirectory, reported: IpoIssue[]): NseIpoDirectory {
  const used = new Set<string>()
  const sameOffer = (issue: IpoIssue, other: IpoIssue) => !used.has(other.id) && other.board === issue.board && issue.openDate !== null && other.openDate !== null
  const matches = new Map<string, IpoIssue>()
  const claim = (issue: IpoIssue, match: IpoIssue | undefined) => { if (match) { used.add(match.id); matches.set(issue.id, match) } }
  for (const issue of base.issues) claim(issue, reported.find((other) => sameOffer(issue, other)
    && normalizeIpoName(other.name) === normalizeIpoName(issue.name) && daysApart(other.openDate!, issue.openDate!) <= 10))
  // Brand and legal names differ, but dates and price together identify an offer when only one fits on each side.
  const terms = (issue: IpoIssue) => issue.openDate && issue.closeDate && issue.priceMin !== null && issue.priceMax !== null
    ? [issue.board, issue.openDate, issue.closeDate, issue.priceMin, issue.priceMax].join('|') : null
  for (const issue of base.issues) {
    const key = matches.has(issue.id) ? null : terms(issue)
    const candidates = key ? reported.filter((other) => sameOffer(issue, other) && terms(other) === key) : []
    if (candidates.length === 1 && base.issues.filter((other) => terms(other) === key).length === 1) claim(issue, candidates[0])
  }
  const issues = base.issues.map((issue): IpoIssue => {
    const match = matches.get(issue.id)
    if (!match) return issue
    // An earlier or revised price band makes the reported GMP percentage wrong for this offer.
    const samePrice = issue.priceMax === null || match.priceMax === null || issue.priceMax === match.priceMax
    return { ...issue, listingDate: issue.listingDate ?? match.listingDate, allotmentDate: issue.allotmentDate ?? match.allotmentDate, lotSize: issue.lotSize ?? match.lotSize,
      priceMin: issue.priceMin ?? match.priceMin, priceMax: issue.priceMax ?? match.priceMax, gmp: issue.gmp ?? (samePrice ? match.gmp : null),
      ...(match.id.startsWith('xflot:') ? { gmpSlug: match.id.slice(6) } : {}) }
  })
  const others = reported.filter((issue) => {
    if (used.has(issue.id)) return false
    const seen = base.known.get(normalizeIpoName(issue.name))
    return seen === undefined || seen !== '' && issue.openDate !== null && issue.openDate > seen && daysApart(issue.openDate, seen) > 30
  })
  const known = new Map(base.known)
  for (const issue of others) known.set(normalizeIpoName(issue.name), issue.openDate ?? '')
  return { issues: [...issues, ...others], known }
}

/** The feed carries at most 200 issues, so current ones must never be the ones dropped. */
function newestFirst(issues: IpoIssue[]): IpoIssue[] {
  const live = (issue: IpoIssue) => issue.status === 'OPEN' || issue.status === 'UPCOMING' ? 1 : 0
  return [...issues].sort((a, b) => live(b) - live(a) || (b.openDate ?? '').localeCompare(a.openDate ?? '')).slice(0, 200)
}

/**
 * IPO discovery, best source first. NSE decides which of its issues exist and their official dates and prices.
 * IPO Guru, when a key is configured, adds current GMP and BSE-only issues. Xflot's documented public API
 * (attribute, poll at most once a minute, keep the disclaimer) fills what is left; it stopped adding issues
 * in November 2026 and still called IPOs that had listed in October "upcoming", so it never overrides the others.
 * GMP Today is no longer read: it answers Vercel's servers with a Cloudflare challenge.
 */
export function createIpoHandler(dependencies: Partial<Dependencies> = {}) {
  const fetcher = dependencies.fetcher ?? fetch, now = dependencies.now ?? Date.now
  const key = dependencies.ipoGuruKey ?? ''
  const budget = createRequestBudget(now)
  let core: (IpoDirectory & { at: number; expiresAt: number; official: boolean; sources: IpoFeed['sources'] }) | null = null
  let reports: (IpoDirectory & { at: number }) | null = null
  const lots = new Map<string, number>()
  let premiums: { issues: IpoIssue[]; at: number } | null = null
  let ttl = CACHE_MS

  async function retrieve(signal: AbortSignal): Promise<string> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(8_000)])
    const response = await fetcher(CORE_URL, { signal: deadline, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error('Source unavailable.')
    return readBoundedText(response, MAX_BYTES, deadline)
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { ...HEADERS, Allow: 'GET' } })
    if ([...new URL(request.url).searchParams].length) return Response.json({ error: 'IPO discovery does not accept portfolio data or query parameters.' }, { status: 400, headers: HEADERS })
    return budget('ipos', () => ttl, async (signal) => {
      const at = now()
      let refreshFailed = false
      if (!core || at >= core.expiresAt) {
        const [nse, guru, xflot] = await Promise.allSettled([
          fetchNseIpos(fetcher, at, signal, lots),
          key ? fetchIpoGuru(fetcher, key, at, signal) : Promise.resolve([]),
          retrieve(signal).then((body) => parseDirectory(JSON.parse(body), at)),
        ])
        if (xflot.status === 'fulfilled') reports = { ...xflot.value, at }
        else if (reports && at - reports.at >= DAY_MS) reports = null
        if (key && guru.status === 'fulfilled') premiums = { issues: guru.value, at }
        else if (premiums && at - premiums.at >= DAY_MS) premiums = null
        const current = nse.status === 'fulfilled' || Boolean(key) && guru.status === 'fulfilled'
        const complete = [nse, guru, xflot].every((result) => result.status === 'fulfilled')
        // Xflot alone can miss current issues, so it only fills in when there is no better list from the past day.
        if (current || xflot.status === 'fulfilled' && !(core?.official && at - core.at < DAY_MS)) {
          const base = nse.status === 'fulfilled' ? nse.value : { issues: [], known: new Map<string, string>() }
          const issues = newestFirst(mergeIpoSources(mergeIpoSources(base, premiums?.issues ?? []), reports?.issues ?? []).issues)
          if (issues.length || !core) core = {
            issues, official: current, at, expiresAt: !current ? at : at + (complete && !(nse.status === 'fulfilled' && nse.value.lotsMissing) ? CACHE_MS : PARTIAL_MS),
            sources: [...(nse.status === 'fulfilled' ? [NSE_SOURCE] : []), ...(premiums ? [IPO_GURU_SOURCE] : []), ...(reports ? [XFLOT_SOURCE] : [])],
            warnings: [...(current && !complete ? ['Some IPO sources could not be refreshed.'] : []), ...reports?.warnings ?? []],
            ...(reports?.disclaimer ? { disclaimer: reports.disclaimer } : {}),
          }
          else refreshFailed = true
        }
        if (!current) refreshFailed = true
      }
      ttl = refreshFailed || !core ? RETRY_MS : core.expiresAt - at
      if (!core) return Response.json({ error: 'IPO details are unavailable. Try again shortly.' }, { status: 502, headers: HEADERS })
      const warnings = [...(refreshFailed ? ['IPO details could not be refreshed. Showing the last available data when possible.'] : []), ...core.warnings]
      const payload: IpoFeed = {
        issues: core.issues,
        fetchedAt: core.at,
        sources: core.sources,
        warnings, stale: refreshFailed,
        ...(core.disclaimer ? { disclaimer: core.disclaimer } : {}),
      }
      // Share fully refreshed feeds for the rest of their source lifetime, and a retained feed only until the next retry.
      return Response.json(payload, { headers: { ...HEADERS, ...cdnCache(ttl / 1000) } })
    })
  }
}


// ---------------------------------------------------------------------------
// Daily GMP trend for one issue, served by the same function as the list.
// ---------------------------------------------------------------------------


interface ParsedTrend { points: IpoGmpPoint[]; sourceUrl: string; sourceUpdatedAt: null; gmp: IpoGmp | null }
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * Xflot's dated GMP reports for one issue, as one median per reported day before listing.
 * No interpolation or backfill: days without a report stay absent. A listed issue also gets its final pre-listing GMP.
 */
export function parseIpoGmpTrend(reports: unknown, issue: IpoIssue, slug: string, at: number): ParsedTrend | null {
  if (!Array.isArray(reports) || reports.length > MAX_REPORTS) throw new Error('Historical GMP reports are invalid.')
  if (!isIpoDate(issue.openDate) || !finite(issue.priceMax) || issue.priceMax <= 0) return null
  const today = new Date(at + 19_800_000).toISOString().slice(0, 10)
  const days = new Map<string, number[]>()
  for (const report of reports) {
    if (!record(report) || typeof report.observedAt !== 'string' || !finite(report.gmp)) continue
    const day = report.observedAt.slice(0, 10)
    if (!isIpoDate(day) || day > today || issue.listingDate && day >= issue.listingDate) continue
    days.set(day, [...days.get(day) ?? [], report.gmp])
  }
  if (!days.size) return null
  const sourceUrl = `https://www.xflot.com/ipo/${slug}`
  const points = [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, values]) => ({ date, amount: median(values) }))
  const final = issue.status === 'LISTED' ? points.filter((point) => point.date >= issue.openDate!).at(-1) : undefined
  const reported = final ? days.get(final.date)! : []
  const gmp: IpoGmp | null = final ? { amount: final.amount, percent: final.amount / issue.priceMax * 100, source: 'Xflot', sourceUrl,
    asOfDate: final.date, observedAt: null, sourceUpdatedAt: null, sources: reported.length,
    rangeLow: reported.length > 1 ? Math.min(...reported) : null, rangeHigh: reported.length > 1 ? Math.max(...reported) : null } : null
  return { points, sourceUrl, sourceUpdatedAt: null, gmp }
}

export function createIpoGmpHistoryHandler(dependencies: Partial<Dependencies> = {}) {
  const fetcher = dependencies.fetcher ?? fetch, now = dependencies.now ?? Date.now
  const budget = createRequestBudget(now)

  async function retrieve(url: string, signal: AbortSignal): Promise<string> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(6_000)])
    const response = await fetcher(url, { signal: deadline, redirect: 'error', headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error('Historical IPO source is unavailable.')
    return readBoundedText(response, MAX_BYTES, deadline)
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { ...HEADERS, Allow: 'GET' } })
    const params = [...new URL(request.url).searchParams]
    const slug = params[0]?.[1]
    if (params.length !== 1 || params[0][0] !== 'slug' || !isIpoGmpHistorySlug(slug)) {
      return Response.json({ error: 'Choose one valid IPO issue.' }, { status: 400, headers: HEADERS })
    }
    return budget(slug, CACHE_MS, async (signal) => {
      const checkedAt = now()
      const missing = () => Response.json({ slug, gmp: null, points: [], checkedAt } satisfies IpoGmpHistoryResponse, { headers: HEADERS })
      const raw: unknown = JSON.parse(await retrieve(`https://www.xflot.com/api/public/market/ipos/${slug}`, signal))
      if (!record(raw) || raw.ok !== true || !record(raw.ipo) || raw.ipo.slug !== slug) throw new Error('Historical IPO identity changed.')
      let issue: IpoIssue | undefined
      try { issue = parseIpoDirectory({ ok: true, ipos: [raw.ipo] }, checkedAt)[0] } catch { return missing() }
      if (!issue) return missing()
      const trend = parseIpoGmpTrend(raw.ipo.gmp ?? [], issue, slug, checkedAt)
      if (!trend) return missing()
      // Half the client lifetime, so a shared response still has time left in the browser cache.
      return Response.json({ slug, ...trend, gmp: issue.gmp ? null : trend.gmp, checkedAt } satisfies IpoGmpHistoryResponse, { headers: { ...HEADERS, ...cdnCache(CACHE_MS / 2000) } })
    })
  }
}

const handleIpoRequest = createIpoHandler({ ipoGuruKey: process.env.IPOGURU_API_KEY?.trim() })
const handleIpoGmpHistoryRequest = createIpoGmpHistoryHandler()

/** One deployed function: `/api/ipos` lists issues; `/api/ipos?slug=<issue>` returns that issue's daily GMP trend. */
export function handleIpoApiRequest(request: Request): Promise<Response> {
  return new URL(request.url).searchParams.has('slug') ? handleIpoGmpHistoryRequest(request) : handleIpoRequest(request)
}

export default { fetch: handleIpoApiRequest }
