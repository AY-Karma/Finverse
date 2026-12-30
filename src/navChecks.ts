import type { HistoryPoint } from './live'
import { lastNavRefreshAt, latestDueNavDate } from './navRefreshSchedule'

export const NAV_CHECKS_KEY = 'finverse:nav-checks:v1'
const KEEP_MS = 7 * 24 * 60 * 60_000

/** The last time a fund was looked up, with the NAVs held since. `fetchedAt` is behind `at` when that lookup got no answer. */
export interface NavCheck { at: number; fetchedAt?: number; points: HistoryPoint[] }

export function validNavs(points: unknown): HistoryPoint[] {
  return Array.isArray(points) ? (points as Partial<HistoryPoint>[]).filter((point): point is HistoryPoint =>
    /^\d{4}-\d{2}-\d{2}$/.test(point?.date ?? '') && Number.isFinite(point.close) && point.close! > 0) : []
}

/** Holds the checks when browser storage is full or blocked. */
let unsaved: Record<string, NavCheck> | null = null

function loadNavChecks(now: number): Record<string, NavCheck> {
  try {
    const saved: Record<string, Partial<NavCheck>> = unsaved ?? JSON.parse(localStorage.getItem(NAV_CHECKS_KEY) ?? '{}')
    return Object.fromEntries(Object.entries(saved).flatMap(([key, check]): [string, NavCheck][] =>
      typeof check?.at === 'number' && check.at <= now && check.at > now - KEEP_MS
        ? [[key, { at: check.at, points: validNavs(check.points), ...(typeof check.fetchedAt === 'number' ? { fetchedAt: check.fetchedAt } : {}) }]] : []))
  } catch { return {} }
}

export function savedNavCheck(key: string | number, now = Date.now()): NavCheck | undefined {
  return loadNavChecks(now)[key]
}

/** Records lookups by the time they started. An unanswered one (null) or an older answer keeps the NAVs already held. */
export function recordNavChecks(answers: Iterable<readonly [string | number, HistoryPoint[] | null]>, askedAt = Date.now()): void {
  const checks = loadNavChecks(Date.now())
  for (const [key, points] of answers) {
    const held = checks[key]
    const newer = points && (points.at(-1)?.date ?? '') >= (held?.points.at(-1)?.date ?? '') ? points : held?.points ?? []
    const fetchedAt = points ? askedAt : held?.fetchedAt
    checks[key] = { at: askedAt, points: newer, ...(fetchedAt ? { fetchedAt } : {}) }
  }
  try {
    localStorage.setItem(NAV_CHECKS_KEY, JSON.stringify(checks))
    unsaved = null
  } catch { unsaved = checks }
}

/** Whether this lookup already ran since the most recent check time. */
export function checkedThisRound(check: NavCheck | undefined, now = Date.now()): boolean {
  return !!check && check.at >= lastNavRefreshAt(now)
}

/** True only when a NAV newer than the one held could be out and has not been looked for since the last check time. */
export function navCheckDue(code: number, now = Date.now()): boolean {
  const check = savedNavCheck(code, now)
  return !checkedThisRound(check, now) && (check?.points.at(-1)?.date ?? '') < latestDueNavDate(now)
}

/** Whether a displayed fund price could change: a check is due, or a newer NAV is already saved. */
export function navUpdateNeeded(code: number, shownAt: number | undefined, now = Date.now()): boolean {
  const held = savedNavCheck(code, now)?.points.at(-1)
  return navCheckDue(code, now) || (!!held && Date.parse(`${held.date}T00:00:00+05:30`) > (shownAt ?? 0))
}
