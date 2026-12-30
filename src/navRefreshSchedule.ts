import { marketHolidays } from './marketCalendar'

const DAY_MS = 24 * 60 * 60_000
const IST_OFFSET_MS = 330 * 60_000
/** AMFI's deadline for the day's NAVs is 11 pm IST; this check follows it. */
const NIGHT_CHECK_MINUTE = 23 * 60 + 17

// The night check finds nearly every NAV. The rest, just after MFAPI's ingestion runs (https://www.mfapi.in/), only matter when one is late.
const CHECK_MINUTES_IST = [3 * 60 + 11, 5 * 60 + 7, 10 * 60 + 7, 14 * 60 + 7, 18 * 60 + 7, 21 * 60 + 7, NIGHT_CHECK_MINUTE]

function istDayStart(now: number): number {
  if (!Number.isFinite(now)) throw new RangeError('NAV refresh time must be a finite timestamp.')
  return Math.floor((now + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS
}

/** The next check time after now. */
export function nextNavRefreshAt(now = Date.now()): number {
  const dayStart = istDayStart(now)
  const minute = CHECK_MINUTES_IST.find((item) => dayStart + item * 60_000 > now)
  return minute === undefined ? dayStart + DAY_MS + CHECK_MINUTES_IST[0] * 60_000 : dayStart + minute * 60_000
}

/** The check time at or before now. */
export function lastNavRefreshAt(now = Date.now()): number {
  const dayStart = istDayStart(now)
  const minute = CHECK_MINUTES_IST.filter((item) => dayStart + item * 60_000 <= now).at(-1)
  return minute === undefined ? dayStart - DAY_MS + NIGHT_CHECK_MINUTE * 60_000 : dayStart + minute * 60_000
}

/** The newest business day whose NAVs should be out, as YYYY-MM-DD. Nothing newer is worth asking for. */
export function latestDueNavDate(now = Date.now()): string {
  const ist = new Date(now + IST_OFFSET_MS)
  if (ist.getUTCHours() * 60 + ist.getUTCMinutes() < NIGHT_CHECK_MINUTE) ist.setUTCDate(ist.getUTCDate() - 1)
  for (;;) {
    const date = ist.toISOString().slice(0, 10)
    if (![0, 6].includes(ist.getUTCDay()) && !marketHolidays(date.slice(0, 4))?.some((holiday) => holiday.date === date)) return date
    ist.setUTCDate(ist.getUTCDate() - 1)
  }
}
