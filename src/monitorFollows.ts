import { isCalendarDate } from './fundBusinessDays'

/** Things the user asked to be notified about: economic-calendar days. */
export interface MonitorFollows {
  /** IST dates whose economic-calendar events become notifications on that day. */
  days: string[]
  /** Notifications marked done. */
  dismissed: string[]
}

export const EMPTY_FOLLOWS: MonitorFollows = { days: [], dismissed: [] }
const MAX_FOLLOWS = 200
const MAX_DISMISSED = 500

const text = (value: unknown, limit: number) => typeof value === 'string' && value.trim() && value.length <= limit ? value.trim() : null

/** Returns null when the saved value is malformed, so storage and backups can reject it. Company follows from older versions are ignored. */
export function parseMonitorFollows(value: unknown): MonitorFollows | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (!Array.isArray(row.days) || !Array.isArray(row.dismissed)
    || row.days.length > MAX_FOLLOWS || row.dismissed.length > MAX_DISMISSED) return null
  const days = row.days.filter((day): day is string => typeof day === 'string' && isCalendarDate(day))
  const dismissed = row.dismissed.map((id) => text(id, 300))
  if (days.length !== row.days.length || dismissed.some((id) => !id)) return null
  return { days: [...new Set(days)], dismissed: [...new Set(dismissed as string[])] }
}

export function toggleFollowedDay(follows: MonitorFollows, day: string, today: string): MonitorFollows {
  const days = follows.days.filter((item) => item >= today)
  return { ...follows, days: days.includes(day) ? days.filter((item) => item !== day) : [...days, day].sort().slice(-MAX_FOLLOWS) }
}

export function dismissFollowNotice(follows: MonitorFollows, id: string): MonitorFollows {
  return follows.dismissed.includes(id) ? follows : { ...follows, dismissed: [...follows.dismissed, id].slice(-MAX_DISMISSED) }
}
