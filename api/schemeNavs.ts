import { cdnCache, createRequestBudget, readBoundedText } from './_requestBudget.js'
import { MAX_SCHEME_CODES } from '../src/marketDataProtocol.js'
import { HEADERS, IST_OFFSET_MS } from './marketMood.js'

// AMFI's own NAV report. It has no per-scheme filter and lists every scheme for each day, so one answer covers a short window.
const REPORT_URL = 'https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx'
const DAY_MS = 24 * 60 * 60_000
const WINDOW_DAYS = 7
/** Reaches back past the longest market closure, so a scheme's previous NAV is included. */
const RECENT_DAYS = 7

/** NAVs arrive from the evening until fund-of-funds deadlines at 10 am, so a copy read between those keeps for longer. */
function navTtl(now: number): number {
  const hour = new Date(now + IST_OFFSET_MS).getUTCHours()
  return hour >= 11 && hour < 19 ? 60 * 60_000 : 10 * 60_000
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const SCHEME_CODE = /^[1-9]\d{0,8}$/

type SchemeNav = { date: string; close: number }

const isoDay = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10)

function amfiDate(iso: string): string {
  const [year, month, day] = iso.split('-')
  return `${day}-${MONTHS[Number(month) - 1]}-${year}`
}

/** Published NAVs from AMFI's semicolon-separated report for the wanted schemes, oldest first. */
export function parseNavReport(report: string, wanted: (code: string) => boolean = () => true): Map<string, SchemeNav[]> {
  const [header, ...lines] = report.split(/\r?\n/)
  const columns = header.replace(/^\uFEFF/, '').split(';').map((name) => name.trim().toLowerCase())
  const navColumn = columns.indexOf('net asset value'), dateColumn = columns.indexOf('date')
  if (columns[0] !== 'scheme code' || navColumn < 0 || dateColumn < 0) throw new Error('AMFI NAV report format changed.')
  const schemes = new Map<string, Map<string, number>>()
  for (const line of lines) {
    const code = /^(\d+);/.exec(line)?.[1]
    if (!code || !wanted(code)) continue
    const cells = line.split(';')
    const [, day, month, year] = /^(\d{2})-([A-Z][a-z]{2})-(\d{4})$/.exec(cells[dateColumn]?.trim() ?? '') ?? []
    const monthIndex = MONTHS.indexOf(month)
    const close = Number(cells[navColumn])
    if (monthIndex < 0 || !Number.isFinite(close) || close <= 0) continue
    const navs = schemes.get(code) ?? new Map<string, number>()
    schemes.set(code, navs.set(`${year}-${String(monthIndex + 1).padStart(2, '0')}-${day}`, close))
  }
  return new Map([...schemes].map(([code, navs]) => [code, [...navs].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date))]))
}

export function createSchemeNavsHandler(dependencies: { fetcher?: typeof fetch; now?: () => number } = {}) {
  const fetcher = dependencies.fetcher ?? fetch
  const now = dependencies.now ?? Date.now
  const budget = createRequestBudget(now)
  let recent: { expiresAt: number; navs: Promise<Map<string, SchemeNav[]>> } | null = null

  async function readReport(from: string, to: string, signal: AbortSignal, wanted?: (code: string) => boolean) {
    const response = await fetcher(`${REPORT_URL}?frmdt=${amfiDate(from)}&todt=${amfiDate(to)}`, { headers: { Accept: 'text/plain' }, signal })
    if (!response.ok) throw new Error(`AMFI returned HTTP ${response.status}.`)
    return parseNavReport(await readBoundedText(response, 16 * 1024 * 1024, signal), wanted)
  }

  /** The last two NAVs of every scheme, read once and shared by all visitors. */
  function recentNavs(today: string, signal: AbortSignal): Promise<Map<string, SchemeNav[]>> {
    if (recent && recent.expiresAt > now()) return recent.navs
    const from = isoDay(Date.parse(`${today}T00:00:00Z`) - RECENT_DAYS * DAY_MS)
    const navs = readReport(from, today, signal).then((schemes) => {
      if (!schemes.size) throw new Error('AMFI NAV report is empty.')
      return new Map([...schemes].map(([code, points]) => [code, points.slice(-2)]))
    })
    const entry = recent = { expiresAt: now() + navTtl(now()), navs }
    navs.catch(() => { if (recent === entry) recent = null })
    return navs
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: HEADERS })
    const params = new URL(request.url).searchParams
    const today = isoDay(now() + IST_OFFSET_MS)
    const answer = (data: unknown) => Response.json(data, { headers: { ...HEADERS, ...cdnCache(navTtl(now()) / 1000) } })
    const list = params.get('codes')
    if (list !== null) {
      const codes = [...new Set(list.split(','))].sort()
      if (codes.length > MAX_SCHEME_CODES || !codes.every((code) => SCHEME_CODE.test(code))) {
        return Response.json({ error: `Provide 1 to ${MAX_SCHEME_CODES} scheme codes.` }, { status: 400, headers: HEADERS })
      }
      return budget(`latest:${codes}`, () => navTtl(now()), async (signal) => {
        const navs = await recentNavs(today, signal)
        return answer({ navs: Object.fromEntries(codes.flatMap((code) => navs.has(code) ? [[code, navs.get(code)]] : [])) })
      }, request)
    }
    const code = params.get('code') ?? '', from = params.get('from') ?? ''
    const start = /^\d{4}-\d{2}-\d{2}$/.test(from) ? Date.parse(`${from}T00:00:00Z`) : NaN
    if (!SCHEME_CODE.test(code) || !Number.isFinite(start) || isoDay(start) !== from || from > today) {
      return Response.json({ error: 'Provide a scheme code and a start date up to today.' }, { status: 400, headers: HEADERS })
    }
    const windowEnd = isoDay(start + (WINDOW_DAYS - 1) * DAY_MS)
    const to = windowEnd < today ? windowEnd : today
    return budget(`${code}:${from}:${to}`, () => navTtl(now()), async (signal) =>
      answer({ points: (await readReport(from, to, signal, (row) => row === code)).get(code) ?? [] }), request)
  }
}

export const handleSchemeNavsRequest = createSchemeNavsHandler()
export default { fetch: handleSchemeNavsRequest }
