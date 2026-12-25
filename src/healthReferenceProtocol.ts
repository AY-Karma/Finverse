export type SurveillanceLevel = 'watch' | 'high'

export interface SurveillanceFlag {
  symbol: string
  isin: string
  level: SurveillanceLevel
  label: string
}

/** Public NSE facts about every listed company. The request for it names no holding. */
export interface HealthReference {
  /** Null when NSE's surveillance lists could not be read; an empty watch is never assumed. */
  flags: SurveillanceFlag[] | null
  /** Trailing price-to-earnings, without one-off items, by NSE symbol. Companies without a positive figure are absent. */
  earnings: { asOf: string; index: number; companies: Record<string, number> } | null
}

export const HEALTH_REFERENCE_TTL = 3 * 60 * 60_000
const SYMBOL = /^[A-Z0-9&_-]{1,30}$/
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/
const MAX_ROWS = 10_000

export const isHealthSymbol = (value: unknown): value is string => typeof value === 'string' && SYMBOL.test(value)
export const isHealthIsin = (value: unknown): value is string => typeof value === 'string' && ISIN.test(value)
export const isEarningsRatio = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

function parseFlags(value: unknown): SurveillanceFlag[] | null {
  if (value === null) return null
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw new Error('The surveillance list could not be verified.')
  return value.map((item) => {
    const row = item as Partial<SurveillanceFlag> | null
    if (!row || !isHealthSymbol(row.symbol) || !isHealthIsin(row.isin) || (row.level !== 'watch' && row.level !== 'high')
      || typeof row.label !== 'string' || !row.label || row.label.length > 80) throw new Error('The surveillance list could not be verified.')
    return { symbol: row.symbol, isin: row.isin, level: row.level, label: row.label }
  })
}

function parseEarnings(value: unknown): HealthReference['earnings'] {
  if (value === null) return null
  const row = value as Partial<NonNullable<HealthReference['earnings']>> | undefined
  if (!row || typeof row.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.asOf) || !isEarningsRatio(row.index)
    || !row.companies || typeof row.companies !== 'object' || Array.isArray(row.companies)) throw new Error('The earnings ratios could not be verified.')
  const companies = Object.entries(row.companies)
  if (companies.length > MAX_ROWS || companies.some(([symbol, ratio]) => !isHealthSymbol(symbol) || !isEarningsRatio(ratio))) throw new Error('The earnings ratios could not be verified.')
  return { asOf: row.asOf, index: row.index, companies: Object.fromEntries(companies) }
}

export function parseHealthReference(value: unknown): HealthReference {
  if (!value || typeof value !== 'object') throw new Error('The NSE reference could not be verified.')
  const row = value as Record<string, unknown>
  const reference = { flags: parseFlags(row.flags), earnings: parseEarnings(row.earnings) }
  if (!reference.flags && !reference.earnings) throw new Error('The NSE reference is empty.')
  return reference
}
