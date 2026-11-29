/** FII and DII index-futures positioning and India VIX across a completed recap period (public end-of-day data). */

export interface FuturesPosition { long: number; short: number }
export interface PositioningSession { date: string; fii: FuturesPosition; dii: FuturesPosition }
export interface VixClose { date: string; close: number }

export interface PeriodPositioning {
  from: string
  through: string
  /** Sessions inside the period, oldest first. */
  sessions: PositioningSession[]
  /** The last session before the period, the starting point for weekly changes. */
  baseline?: PositioningSession
  vix: VixClose[]
  vixBaseline?: VixClose
  /** India VIX closing range over the year ending with the period. */
  vixYear?: { low: number; high: number }
}

const DAY_MS = 86_400_000

export const longShare = (position: FuturesPosition) => position.long + position.short > 0 ? position.long / (position.long + position.short) * 100 : 50

/** Read the FII and DII index-futures rows from NSE's participant-wise open interest CSV. */
export function parseParticipantFutures(csv: string): { fii: FuturesPosition; dii: FuturesPosition } | null {
  const lines = csv.split(/\r?\n/).map((line) => line.split(',').map((cell) => cell.trim().replace(/^"+|"+$/g, '')))
  const header = lines.find((line) => line.includes('Future Index Long'))
  if (!header) return null
  const read = (participant: string): FuturesPosition | null => {
    const row = lines.find((line) => line[0]?.toUpperCase() === participant)
    const long = Number(row?.[header.indexOf('Future Index Long')]), short = Number(row?.[header.indexOf('Future Index Short')])
    return row && Number.isFinite(long) && Number.isFinite(short) && long >= 0 && short >= 0 ? { long, short } : null
  }
  const fii = read('FII'), dii = read('DII')
  return fii && dii ? { fii, dii } : null
}

/** Split a response into the period and its preceding baseline session. */
export function splitPositioning(from: string, through: string, sessions: PositioningSession[], vix: VixClose[], vixYear?: PeriodPositioning['vixYear']): PeriodPositioning {
  const inside = <T extends { date: string }>(rows: T[]) => rows.filter((row) => row.date >= from && row.date <= through).sort((a, b) => a.date.localeCompare(b.date))
  const before = <T extends { date: string }>(rows: T[]) => rows.filter((row) => row.date < from).sort((a, b) => a.date.localeCompare(b.date)).at(-1)
  return { from, through, sessions: inside(sessions), baseline: before(sessions), vix: inside(vix), vixBaseline: before(vix), ...(vixYear ? { vixYear } : {}) }
}

/** Headline from the period's FII positioning change and India VIX move. */
export function positioningTitle(data: PeriodPositioning): string {
  const first = data.baseline ?? data.sessions[0], last = data.sessions.at(-1)
  const fiiDelta = first && last ? longShare(last.fii) - longShare(first.fii) : 0
  const startVix = (data.vixBaseline ?? data.vix[0])?.close, endVix = data.vix.at(-1)?.close
  const vixMove = startVix && endVix ? (endVix / startVix - 1) * 100 : 0
  const fii = fiiDelta >= 1 ? 'FIIs leaned long' : fiiDelta <= -1 ? 'FIIs leaned short' : 'FIIs held their bets'
  if (!startVix || !endVix) return fii
  const vix = vixMove <= -3 ? 'fear eased' : vixMove >= 3 ? 'fear rose' : 'volatility held'
  return `${fii} as ${vix}`
}

/** Positioning covers completed sessions only: a period running through today stops at yesterday. */
export function positioningPeriod(edition: { from: string; through: string }, today: string): { from: string; through: string } | null {
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
  const through = edition.through < today ? edition.through : yesterday
  return edition.from <= through ? { from: edition.from, through } : null
}
