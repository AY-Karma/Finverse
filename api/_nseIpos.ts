import { isIpoDate, type IpoBoard, type IpoIssue, type IpoStatus } from '../src/ipoProtocol.js'
import { readBoundedText } from './_requestBudget.js'

const NSE = 'https://www.nseindia.com'
const MAX_BYTES = 3 * 1024 * 1024
/** The app shows a week of finished issues; a wider window keeps late listing dates attached to them. */
const RECENT_DAYS = 90
const MAX_LOT_LOOKUPS = 12
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
type Row = Record<string, unknown>

export interface NseIpoDirectory {
  issues: IpoIssue[]
  /** Latest opening date of every company NSE has listed, so another source cannot call a finished issue upcoming. */
  known: Map<string, string>
}

const text = (value: unknown): string => typeof value === 'string' ? value.trim().slice(0, 200) : ''

export function normalizeIpoName(value: string): string {
  return value.toLowerCase().replace(/&/g, 'and').replace(/\b(?:limited|ltd)\b/g, '').replace(/[^a-z0-9]/g, '')
}

export function istDay(at: number): string { return new Date(at + 19_800_000).toISOString().slice(0, 10) }

/** NSE dates read `18-Dec-2026` or `21-DEC-2026`, and `-` while unknown. */
export function nseDate(value: unknown): string | null {
  const match = /^(\d{1,2})-([a-z]{3})-(\d{4})$/i.exec(text(value))
  const month = match ? MONTHS.indexOf(match[2].toUpperCase()) + 1 : 0
  if (!match || !month) return null
  const parsed = `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`
  return isIpoDate(parsed) ? parsed : null
}

/** NSE price bands are typed by hand: `Rs.512 to Rs.539`, `Rs 12 to Rs.13`, `Rs.99`, `81`. */
export function nsePriceBand(value: unknown): { low: number; high: number } | null {
  const prices = (text(value).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((price) => Number(price.replace(/,/g, '')))
  if (!prices.length || prices.length > 2 || prices.some((price) => !Number.isFinite(price) || price <= 0)) return null
  const low = prices[0], high = prices.at(-1)!
  return low <= high ? { low, high } : null
}

/** Company shares only: NSE's lists also carry debt, REIT and InvIT offers. */
function boardOf(row: Row): IpoBoard | null {
  const kind = text(row.series) || text(row.securityType)
  return kind === 'SME' ? 'SME' : kind === 'EQ' || kind === 'Equity' ? 'MAINBOARD' : null
}

export function issueStatusOn(day: string, open: string, close: string, listing: string | null): IpoStatus {
  if (listing && listing <= day) return 'LISTED'
  if (open > day) return 'UPCOMING'
  return close < day ? 'CLOSED' : 'OPEN'
}

export function parseNseIpos(current: unknown, upcoming: unknown, past: unknown, at: number): NseIpoDirectory {
  if (!Array.isArray(current) || !Array.isArray(past)) throw new Error('NSE IPO format changed.')
  const day = istDay(at), recentFrom = istDay(at - RECENT_DAYS * 86_400_000)
  const known = new Map<string, string>(), issues = new Map<string, IpoIssue>()
  // Finished issues come first so a listing date is kept when an issue is briefly in both lists.
  for (const input of [...past, ...current, ...(Array.isArray(upcoming) ? upcoming : [])]) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) continue
    const row = input as Row
    const name = text(row.companyName) || text(row.company), symbol = text(row.symbol).toUpperCase(), board = boardOf(row)
    const open = nseDate(row.issueStartDate ?? row.ipoStartDate), close = nseDate(row.issueEndDate ?? row.ipoEndDate)
    if (!name || !board || !open || !close || open > close) continue
    const key = normalizeIpoName(name)
    if (open > (known.get(key) ?? '')) known.set(key, open)
    if (!/^[A-Z0-9][A-Z0-9&-]{0,24}$/.test(symbol) || /withdrawn/i.test(`${name} ${text(row.issueType)}`)) continue
    const id = `nse:${symbol}`, earlier = issues.get(id)
    const reported = nseDate(row.listingDate) ?? (earlier?.openDate === open ? earlier.listingDate : null)
    // Shares list within days of closing; a much later date belongs to another security filed under the company's old issue.
    const listing = reported && reported >= close && Date.parse(reported) - Date.parse(close) <= 45 * 86_400_000 ? reported : null
    if ((listing ?? close) < recentFrom || earlier && earlier.openDate! > open) continue
    const band = nsePriceBand(row.priceRange ?? row.issuePrice)
    const status = issueStatusOn(day, open, close, listing)
    issues.set(id, { id, name, board, status, openDate: open, closeDate: close, listingDate: listing, allotmentDate: null,
      priceMin: band?.low ?? null, priceMax: band?.high ?? null, lotSize: null,
      sourceUrl: `${NSE}/market-data/issue-information?symbol=${encodeURIComponent(symbol)}&series=${board === 'SME' ? 'SME' : 'EQ'}&type=${status === 'OPEN' || status === 'UPCOMING' ? 'Active' : 'Past'}`,
      gmp: null })
  }
  if (!known.size && current.length + past.length > 0) throw new Error('NSE IPO identities changed.')
  return { issues: [...issues.values()], known }
}

export function parseNseLot(value: unknown): number | null {
  const list = (value as { issueInfo?: { dataList?: unknown } } | null)?.issueInfo?.dataList
  if (!Array.isArray(list)) return null
  const row = list.find((item: Row | null) => item?.title === 'Minimum Order Quantity') as Row | undefined
  const quantity = Number(/^([\d,]+)\s+Equity Shares/i.exec(text(row?.value))?.[1].replace(/,/g, ''))
  return Number.isInteger(quantity) && quantity > 0 ? quantity : null
}

/**
 * NSE's own public issue lists: official dates and prices, but no grey-market premium.
 * NSE usually answers within a second but can take six, so lot sizes are kept in `lots` between refreshes and
 * `lotsMissing` says when some are still to come. Everything settles within eight seconds.
 */
export async function fetchNseIpos(fetcher: typeof fetch, at: number, signal: AbortSignal, lots: Map<string, number>): Promise<NseIpoDirectory & { lotsMissing: boolean }> {
  const overall = AbortSignal.any([signal, AbortSignal.timeout(8_000)])
  const read = async (path: string, milliseconds: number): Promise<unknown> => {
    const deadline = AbortSignal.any([overall, AbortSignal.timeout(milliseconds)])
    const response = await fetcher(`${NSE}${path}`, { signal: deadline, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error('NSE IPO lists are unavailable.')
    return JSON.parse(await readBoundedText(response, MAX_BYTES, deadline))
  }
  const [current, upcoming, past] = await Promise.all([
    read('/api/ipo-current-issue', 7_000), read('/api/all-upcoming-issues?category=ipo', 7_000).catch(() => []), read('/api/public-past-issues', 7_000),
  ])
  const directory = parseNseIpos(current, upcoming, past, at)
  // SME bids need more than one lot, so only mainboard quantities can stand for the minimum investment.
  const open = directory.issues.filter((issue) => issue.status === 'OPEN' && issue.board === 'MAINBOARD')
  await Promise.all(open.filter((issue) => !lots.has(issue.id)).slice(0, MAX_LOT_LOOKUPS).map(async (issue) => {
    try {
      const lot = parseNseLot(await read(`/api/ipo-detail?symbol=${encodeURIComponent(issue.id.slice(4))}&series=EQ`, 4_000))
      if (lot !== null) lots.set(issue.id, lot)
    } catch { /* The issue is still useful without its lot size. */ }
  }))
  for (const issue of open) issue.lotSize = lots.get(issue.id) ?? null
  for (const id of lots.keys()) if (!open.some((issue) => issue.id === id)) lots.delete(id)
  return { ...directory, lotsMissing: open.some((issue) => issue.lotSize === null) }
}
