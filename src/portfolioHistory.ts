import type { PortfolioSnapshot } from './types'
import { workspaceWritesBlocked } from './workspaceStorage'
import { setItemOverPriceHistory } from './priceHistoryCache'

const KEY = 'finverse:portfolio-snapshots'
const MAX_SNAPSHOTS = 730
const DAY_MS = 24 * 60 * 60 * 1000
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

function validSnapshot(value: unknown): value is PortfolioSnapshot {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<PortfolioSnapshot>
  return [item.at, item.value, item.invested, item.pnl, item.holdingCount].every((n) => typeof n === 'number' && Number.isFinite(n))
}

// Every price update reads this record, so an unchanged one is parsed only once.
let parsed: { raw: string; snapshots: PortfolioSnapshot[] } | null = null

export function loadPortfolioSnapshots(): PortfolioSnapshot[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    if (parsed?.raw === raw) return parsed.snapshots
    const value = JSON.parse(raw)
    const snapshots = Array.isArray(value) ? compactDailySnapshots(value.filter(validSnapshot)) : []
    parsed = { raw, snapshots }
    return snapshots
  } catch {
    return []
  }
}

/** Days since the epoch in India. */
function tradingDay(at: number): number {
  return Math.floor((at + IST_OFFSET_MS) / DAY_MS)
}

/** The later snapshot of a day wins but keeps an earlier account event or data-quality note. */
function mergeSameDay(previous: PortfolioSnapshot | undefined, snapshot: PortfolioSnapshot): PortfolioSnapshot {
  const dataQuality = snapshot.dataQuality ?? previous?.dataQuality
  const event = snapshot.event ?? previous?.event
  return { ...snapshot, ...(dataQuality ? { dataQuality } : {}), ...(event ? { event } : {}) }
}

/** Keep the latest valued snapshot per Indian market day. An already compact list is returned as it is. */
function compactDailySnapshots(snapshots: PortfolioSnapshot[]): PortfolioSnapshot[] {
  if (snapshots.length <= MAX_SNAPSHOTS && snapshots.every((snapshot, index) => index === 0 || tradingDay(snapshots[index - 1].at) < tradingDay(snapshot.at))) return snapshots
  const byDay = new Map<number, PortfolioSnapshot>()
  for (const snapshot of [...snapshots].sort((a, b) => a.at - b.at)) {
    const day = tradingDay(snapshot.at)
    byDay.set(day, mergeSameDay(byDay.get(day), snapshot))
  }
  return Array.from(byDay.values()).slice(-MAX_SNAPSHOTS)
}

function sameBalance(a: PortfolioSnapshot, b: PortfolioSnapshot): boolean {
  return a.value === b.value && a.invested === b.invested && a.pnl === b.pnl && a.holdingCount === b.holdingCount
    && a.dataQuality === b.dataQuality && JSON.stringify(a.event) === JSON.stringify(b.event)
}

export function updatePortfolioSnapshots(snapshot: PortfolioSnapshot, existing: PortfolioSnapshot[]): PortfolioSnapshot[] {
  const current = compactDailySnapshots(existing)
  const last = current[current.length - 1]
  const next = compactDailySnapshots(last && snapshot.at >= last.at && tradingDay(snapshot.at) === tradingDay(last.at)
    ? [...current.slice(0, -1), mergeSameDay(last, snapshot)]
    : [...current, snapshot])
  const replacement = next[next.length - 1]
  if (last && replacement && next.length === current.length && tradingDay(last.at) === tradingDay(replacement.at) && sameBalance(last, replacement)) return current
  return next
}

export function appendPortfolioSnapshot(snapshot: PortfolioSnapshot, existing?: PortfolioSnapshot[]): PortfolioSnapshot[] {
  const stored = loadPortfolioSnapshots()
  // Another tab may have recorded days this tab has not seen.
  const current = existing && existing !== stored ? compactDailySnapshots([...existing, ...stored]) : stored
  const next = updatePortfolioSnapshots(snapshot, current)
  if (next === current || workspaceWritesBlocked()) return current
  try {
    const raw = JSON.stringify(next)
    setItemOverPriceHistory(KEY, raw)
    parsed = { raw, snapshots: next }
  } catch {
    /* Browser storage may be unavailable or full. */
  }
  return next
}
