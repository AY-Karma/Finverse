import {
  HEALTH_REFERENCE_TTL, isEarningsRatio, isHealthIsin, isHealthSymbol, type HealthReference, type SurveillanceFlag,
} from '../src/healthReferenceProtocol.js'
import { cdnCache, createRequestBudget } from './_requestBudget.js'
import { readNseCsv } from './_nseReference.js'
import { HEADERS, nseFile, sessionCandidates } from './marketMood.js'

// Public NSE files only: the surveillance lists (ASM and GSM), company P/E and index P/E. The answer covers every
// listed company and is the same for everyone, so no request says what a visitor owns.
const PARTIAL_TTL_MS = 5 * 60_000
const ASM_URL = 'https://www.nseindia.com/api/reportASM'
const GSM_URL = 'https://www.nseindia.com/api/reportGSM'
const ARCHIVES = 'https://nsearchives.nseindia.com/content'
const LOOKBACK_SESSIONS = 5
/** Far below what these files hold; fewer rows means the format changed. */
const MIN_COMPANIES = 500
const NUMERALS: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 }
type Row = Record<string, unknown>

/** NSE's own wording, shortened. `serious` picks the entry to show for a company on several lists. */
export function surveillanceStatus(description: string): { serious: boolean; label: string } {
  const stage = (pattern: RegExp) => { const match = description.match(pattern)?.[1]; return match == null ? 0 : NUMERALS[match] ?? (Number(match) || 0) }
  if (/insolvency|\bIBC\b/i.test(description)) return { serious: true, label: 'Insolvency case' }
  const graded = stage(/Graded Surveillance Measure\s*-\s*Stage ([IVX\d]+)/i) || stage(/GSM Stage ([IVX\d]+)/i)
  if (graded) return { serious: true, label: `Graded surveillance, stage ${graded}` }
  const small = stage(/\bESM Stage ([IVX\d]+)/i)
  if (small) return { serious: small >= 2, label: `Small-company surveillance, stage ${small}` }
  const long = stage(/\bLTASM\)?\s*-?\s*Stage ([IVX\d]+)/i)
  if (long) return { serious: long >= 3, label: `Long-term surveillance, stage ${long}` }
  const short = stage(/\bSTASM\)?\s*-?\s*Stage ([IVX\d]+)/i)
  if (short) return { serious: short >= 2, label: `Short-term surveillance, stage ${short}` }
  return { serious: false, label: 'On NSE’s surveillance list' }
}

export function parseSurveillance(asm: string, gsm: string): SurveillanceFlag[] {
  const additional = JSON.parse(asm) as Record<string, { data?: Row[] } | undefined>
  const graded = JSON.parse(gsm) as Row[]
  const groups = [additional?.longterm?.data, additional?.shortterm?.data, graded]
  // NSE always has companies on each list; a missing or empty one is a failed read, not a clean market.
  if (groups.some((rows) => !Array.isArray(rows) || rows.length === 0)) throw new Error('NSE surveillance lists changed.')
  const flags = new Map<string, SurveillanceFlag>()
  const seriousIsins = new Set<string>()
  for (const row of groups.flat() as Row[]) {
    const symbol = String(row?.symbol ?? '').trim().toUpperCase(), isin = String(row?.isin ?? '').trim().toUpperCase()
    if (!isHealthSymbol(symbol) || !isHealthIsin(isin) || typeof row.survDesc !== 'string') continue
    const { serious, label } = surveillanceStatus(row.survDesc)
    if (seriousIsins.has(isin)) continue
    if (serious) seriousIsins.add(isin)
    flags.set(isin, { symbol, isin, label })
  }
  if (!flags.size) throw new Error('NSE surveillance rows changed.')
  return [...flags.values()]
}

export function parseCompanyEarnings(csv: string): Record<string, number> {
  const [header = [], ...rows] = readNseCsv(csv)
  const names = header.map((name) => name.replace(/^\uFEFF/, '').trim().toUpperCase())
  const symbolColumn = names.indexOf('SYMBOL'), ratioColumn = names.indexOf('ADJUSTED P/E')
  if (symbolColumn < 0 || ratioColumn < 0) throw new Error('NSE P/E columns changed.')
  const companies = Object.fromEntries(rows.flatMap((row) => {
    const symbol = row[symbolColumn]?.toUpperCase(), ratio = Number(row[ratioColumn])
    return isHealthSymbol(symbol) && isEarningsRatio(ratio) ? [[symbol, ratio]] : []
  }))
  if (Object.keys(companies).length < MIN_COMPANIES) throw new Error('NSE P/E list is incomplete.')
  return companies
}

export function parseIndexEarnings(csv: string): number {
  const [header = [], ...rows] = readNseCsv(csv)
  const ratioColumn = header.findIndex((name) => name.trim().toUpperCase() === 'P/E')
  const ratio = Number(rows.find((row) => row[0]?.toUpperCase() === 'NIFTY 50')?.[ratioColumn])
  if (ratioColumn < 0 || !isEarningsRatio(ratio)) throw new Error('NSE index P/E is unavailable.')
  return ratio
}

export function createHealthReferenceHandler(dependencies: { fetcher?: typeof fetch; now?: () => number } = {}) {
  const fetcher = dependencies.fetcher ?? fetch
  const now = dependencies.now ?? Date.now
  const budget = createRequestBudget(now)

  async function loadFlags(signal: AbortSignal): Promise<HealthReference['flags']> {
    const [asm, gsm] = await Promise.all([ASM_URL, GSM_URL].map((url) => nseFile(url, fetcher, signal, 1024 * 1024)))
    try { return asm && gsm ? parseSurveillance(asm, gsm) : null } catch { return null }
  }

  /** Both ratios come from the same session, so they compare like with like. */
  async function loadEarnings(signal: AbortSignal): Promise<HealthReference['earnings']> {
    for (const { stamp, date } of sessionCandidates(now(), LOOKBACK_SESSIONS)) {
      signal.throwIfAborted()
      // Published only for trading days, unlike the company file, so it is read first.
      const index = await nseFile(`${ARCHIVES}/indices/ind_close_all_${stamp}.csv`, fetcher, signal, 256 * 1024)
      if (!index) continue
      const companies = await nseFile(`${ARCHIVES}/equities/peDetail/PE_${stamp.slice(0, 4)}${stamp.slice(6)}.csv`, fetcher, signal, 1024 * 1024)
      if (!companies) continue
      try { return { asOf: date, index: parseIndexEarnings(index), companies: parseCompanyEarnings(companies) } } catch { /* Try the session before. */ }
    }
    return null
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: HEADERS })
    if (new URL(request.url).search) return Response.json({ error: 'This reference endpoint does not accept parameters.' }, { status: 400, headers: HEADERS })
    let ttl = HEALTH_REFERENCE_TTL
    return budget('health-reference', () => ttl, async (signal) => {
      const [flags, earnings] = await Promise.all([loadFlags(signal), loadEarnings(signal).catch(() => null)])
      if (!flags && !earnings) return Response.json({ error: 'NSE reference data is temporarily unavailable.' }, { status: 502, headers: HEADERS })
      if (!flags || !earnings) ttl = PARTIAL_TTL_MS
      return Response.json({ flags, earnings } satisfies HealthReference, { headers: { ...HEADERS, 'Cache-Control': 'public, max-age=300', ...cdnCache(ttl / 1000) } })
    }, request)
  }
}

export const handleHealthReferenceRequest = createHealthReferenceHandler()
export default { fetch: handleHealthReferenceRequest }
