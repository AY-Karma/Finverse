import { isIpoDate, isIpoSourceUrl, type IpoGmp, type IpoIssue } from '../src/ipoProtocol.js'
import { issueStatusOn, istDay } from './_nseIpos.js'
import { readBoundedText } from './_requestBudget.js'

/** One call returns three months of mainboard and SME issues on both exchanges, each with its current GMP. */
const IPO_GURU_URL = 'https://www.ipoguru.in/api/v2/ipos?months=3'
const MAX_BYTES = 2 * 1024 * 1024
type Row = Record<string, unknown>

const text = (value: unknown): string => typeof value === 'string' ? value.trim().slice(0, 200) : ''
const day = (value: unknown): string | null => isIpoDate(value) ? value : null
const positive = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
/** GMP figures arrive as text. `"0"` is a real quote; anything unreadable is not a quote. */
function quoted(value: unknown): number | null {
  const parsed = /^[+-]?\d[\d,]*(?:\.\d+)?%?$/.test(text(value)) ? Number(text(value).replace(/[,%]/g, '')) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

function parseGmp(value: unknown, sourceUrl: string, at: number): IpoGmp | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Row, amount = quoted(row.price), updatedAt = Date.parse(text(row.updated_at))
  // A premium means nothing without knowing when it was quoted.
  if (amount === null || !Number.isFinite(updatedAt) || updatedAt <= 0 || updatedAt > at + 300_000) return null
  return { amount, percent: quoted(row.percentage), source: 'IPO Guru', sourceUrl, sourceUpdatedAt: updatedAt, observedAt: null, sources: null, rangeLow: null, rangeHigh: null }
}

export function parseIpoGuru(value: unknown, at: number): IpoIssue[] {
  const rows = value && typeof value === 'object' && (value as Row).success === true ? (value as Row).data : null
  if (!Array.isArray(rows) || rows.length > 500) throw new Error('IPO Guru format changed.')
  const issues = new Map<string, IpoIssue>()
  for (const input of rows) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) continue
    const row = input as Row, slug = text(row.slug), name = text(row.name), type = text(row.type).toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{0,149}$/.test(slug) || !name || type !== 'mainboard' && type !== 'sme') continue
    if (row.sub_type && row.sub_type !== 'Equity') continue
    const openDate = day(row.open_date), closeDate = day(row.close_date), listingDate = day(row.listing_date)
    if (openDate && closeDate && openDate > closeDate) continue
    const status = openDate && closeDate ? issueStatusOn(istDay(at), openDate, closeDate, listingDate) : row.status === 'Upcoming' ? 'UPCOMING' : null
    if (!status) continue
    const low = positive(row.price_min), high = positive(row.price_max), lot = positive(row.lot_size)
    const sourceUrl = isIpoSourceUrl(row.web_url) ? row.web_url : `https://www.ipoguru.in/ipo/${slug}`
    issues.set(slug, { id: `ipoguru:${slug}`, name, board: type === 'sme' ? 'SME' : 'MAINBOARD', status, openDate, closeDate, listingDate, allotmentDate: day(row.allotment_date),
      priceMin: low !== null && high !== null && low > high ? null : low, priceMax: low !== null && high !== null && low > high ? null : high,
      // SME bids need more than one lot, so a lot there would understate the minimum investment.
      lotSize: type === 'mainboard' && lot !== null && Number.isInteger(lot) ? lot : null,
      sourceUrl, gmp: parseGmp(row.gmp, sourceUrl, at) })
  }
  if (!issues.size && rows.length) throw new Error('IPO Guru identities changed.')
  return [...issues.values()]
}

/** Documented API: key in a header, kept on the server, and a visible credit wherever its data is shown. */
export async function fetchIpoGuru(fetcher: typeof fetch, key: string, at: number, signal: AbortSignal): Promise<IpoIssue[]> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6_000)])
  // A redirect could carry the key to another host.
  const response = await fetcher(IPO_GURU_URL, { signal: deadline, redirect: 'error', headers: { Accept: 'application/json', 'X-API-KEY': key } })
  if (!response.ok) throw new Error('IPO Guru is unavailable.')
  return parseIpoGuru(JSON.parse(await readBoundedText(response, MAX_BYTES, deadline)), at)
}
