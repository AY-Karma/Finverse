// Finverse market mood: a 0–100 reading of Indian market sentiment from five public inputs, each scored 0–100 and
// averaged with equal weight. Inspired by fear-and-greed gauges, computed here from NSE and Yahoo data; it is not
// any third party's index. Inputs that cannot be read are left out and reported, never estimated.

export type MoodComponentId = 'volatility' | 'momentum' | 'breadth' | 'safe-haven' | 'fii-futures'
export type MoodBand = 'extreme-fear' | 'fear' | 'neutral' | 'greed' | 'extreme-greed'

/** Data behind each input's small chart. Lines are thinned server-side to keep the payload small. */
export type MoodVisual =
  | { kind: 'line'; points: ClosePoint[]; average?: number[] }
  | { kind: 'pair'; dates: string[]; first: number[]; second: number[]; firstLabel: string; secondLabel: string }
  | { kind: 'sessions'; sessions: { date: string; advances: number; declines: number }[] }
  | { kind: 'split'; long: number; short: number }

export interface MoodComponent {
  id: MoodComponentId
  label: string
  /** 0 is most fearful, 100 most greedy; null when the input was unavailable. */
  score: number | null
  /** One plain sentence describing the reading, or why it is missing. */
  reading: string
  /** Session date (YYYY-MM-DD) the reading describes. */
  asOf: string | null
  visual?: MoodVisual
}

export interface MarketMoodPayload {
  score: number | null
  band: MoodBand | null
  /** Latest session covered by any input. */
  asOf: string | null
  vix: { value: number; change: number | null; asOf: string } | null
  components: MoodComponent[]
  fetchedAt: string
}

export type ClosePoint = { date: string; close: number }

export const MOOD_LABELS: Record<MoodComponentId, string> = {
  volatility: 'Volatility',
  momentum: 'Momentum',
  breadth: 'Breadth',
  'safe-haven': 'Safe-haven demand',
  'fii-futures': 'FII positioning',
}

export const BAND_LABELS: Record<MoodBand, string> = {
  'extreme-fear': 'Extreme fear',
  fear: 'Fear',
  neutral: 'Neutral',
  greed: 'Greed',
  'extreme-greed': 'Extreme greed',
}

const YEAR = 252
const MOMENTUM_WINDOW = 125
const SAFE_HAVEN_WINDOW = 20

export function moodBand(score: number): MoodBand {
  if (score < 25) return 'extreme-fear'
  if (score < 45) return 'fear'
  if (score <= 55) return 'neutral'
  if (score <= 75) return 'greed'
  return 'extreme-greed'
}

/** Share of `values` at or below `value`, as 0–100. */
export function percentileRank(values: number[], value: number): number {
  if (values.length === 0) return 50
  return Math.round(values.filter((item) => item <= value).length / values.length * 100)
}

const round = (value: number, digits = 1) => Number(value.toFixed(digits))
const CHART_POINTS = 84

/** Evenly spaced indexes into a series of `length`, always keeping the newest. */
function thinIndexes(length: number, maximum = CHART_POINTS): number[] {
  if (length <= maximum) return Array.from({ length }, (_, index) => index)
  const step = (length - 1) / (maximum - 1)
  return Array.from({ length: maximum }, (_, index) => Math.round(index * step))
}
const lastYear = <T,>(values: T[]) => values.slice(-YEAR)

/** High volatility is fear: the score falls as India VIX rises within its past year. */
export function volatilityComponent(vix: ClosePoint[]): MoodComponent {
  const last = vix.at(-1)
  if (!last || vix.length < 60) return missing('volatility', 'India VIX history is unavailable.')
  const year = lastYear(vix)
  const rank = percentileRank(year.map((point) => point.close), last.close)
  return {
    id: 'volatility', label: MOOD_LABELS.volatility, score: 100 - rank, asOf: last.date,
    reading: `India VIX ${last.close.toFixed(2)} is higher than ${rank}% of the past year's closes.`,
    visual: { kind: 'line', points: thinIndexes(year.length).map((index) => year[index]) },
  }
}

/** Distance of NIFTY 50 from its 125-session average, ranked against the past year of the same distance. */
export function momentumComponent(nifty: ClosePoint[]): MoodComponent {
  if (nifty.length < MOMENTUM_WINDOW + 60) return missing('momentum', 'NIFTY 50 history is too short.')
  const gaps: number[] = [], averages: number[] = []
  let sum = nifty.slice(0, MOMENTUM_WINDOW).reduce((total, point) => total + point.close, 0)
  for (let index = MOMENTUM_WINDOW - 1; index < nifty.length; index += 1) {
    if (index >= MOMENTUM_WINDOW) sum += nifty[index].close - nifty[index - MOMENTUM_WINDOW].close
    averages.push(sum / MOMENTUM_WINDOW)
    gaps.push(nifty[index].close / averages.at(-1)! - 1)
  }
  const gap = gaps.at(-1)!
  // Chart the last six months: NIFTY 50 against the average it is measured from.
  const recent = nifty.slice(-MOMENTUM_WINDOW), recentAverages = averages.slice(-MOMENTUM_WINDOW)
  const shown = thinIndexes(recent.length)
  return {
    id: 'momentum', label: MOOD_LABELS.momentum, score: percentileRank(lastYear(gaps), gap), asOf: nifty.at(-1)!.date,
    reading: `NIFTY 50 is ${round(Math.abs(gap) * 100)}% ${gap >= 0 ? 'above' : 'below'} its 125-session average.`,
    visual: { kind: 'line', points: shown.map((index) => recent[index]), average: shown.map((index) => recentAverages[index]) },
  }
}

/** NIFTY 50's 20-session return minus gold's, ranked against the past year: money leaving equities for gold is fear. */
export function safeHavenComponent(nifty: ClosePoint[], gold: ClosePoint[]): MoodComponent {
  const goldByDate = new Map(gold.map((point) => [point.date, point.close]))
  const paired = nifty.flatMap((point) => goldByDate.has(point.date) ? [{ date: point.date, nifty: point.close, gold: goldByDate.get(point.date)! }] : [])
  if (paired.length < SAFE_HAVEN_WINDOW + 60) return missing('safe-haven', 'Gold or NIFTY 50 history is unavailable.')
  const spreads: number[] = []
  for (let index = SAFE_HAVEN_WINDOW; index < paired.length; index += 1) {
    const start = paired[index - SAFE_HAVEN_WINDOW], end = paired[index]
    spreads.push((end.nifty / start.nifty - 1) - (end.gold / start.gold - 1))
  }
  const spread = spreads.at(-1)!
  const points = round(Math.abs(spread) * 100)
  const window = paired.slice(-(SAFE_HAVEN_WINDOW + 1)), base = window[0]
  return {
    id: 'safe-haven', label: MOOD_LABELS['safe-haven'], score: percentileRank(lastYear(spreads), spread), asOf: paired.at(-1)!.date,
    reading: `Over 20 sessions NIFTY 50 ${spread >= 0 ? 'beat' : 'trailed'} gold by ${points} percentage points.`,
    visual: {
      kind: 'pair', dates: window.map((point) => point.date), firstLabel: 'NIFTY 50', secondLabel: 'Gold',
      first: window.map((point) => round((point.nifty / base.nifty - 1) * 100, 2)), second: window.map((point) => round((point.gold / base.gold - 1) * 100, 2)),
    },
  }
}

/** Share of NSE equities that closed higher, across recent sessions. Half rising is neutral. */
export function breadthComponent(sessions: { date: string; advances: number; declines: number }[]): MoodComponent {
  const advances = sessions.reduce((sum, session) => sum + session.advances, 0)
  const declines = sessions.reduce((sum, session) => sum + session.declines, 0)
  if (!sessions.length || advances + declines === 0) return missing('breadth', 'NSE session reports are unavailable.')
  const share = Math.round(advances / (advances + declines) * 100)
  const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date))
  return {
    id: 'breadth', label: MOOD_LABELS.breadth, score: share, asOf: ordered.at(-1)!.date,
    reading: `${share}% of NSE stocks that moved closed higher over the last ${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}.`,
    visual: { kind: 'sessions', sessions: ordered },
  }
}

/** Long share of foreign investors' NIFTY index-futures open interest. Half long is neutral. */
export function fiiComponent(position: { date: string; long: number; short: number } | null): MoodComponent {
  if (!position || position.long + position.short <= 0) return missing('fii-futures', 'NSE participant open interest is unavailable.')
  const share = Math.round(position.long / (position.long + position.short) * 100)
  return {
    id: 'fii-futures', label: MOOD_LABELS['fii-futures'], score: share, asOf: position.date,
    reading: `FIIs hold ${share}% of their index-futures contracts long.`,
    visual: { kind: 'split', long: position.long, short: position.short },
  }
}

function missing(id: MoodComponentId, reading: string): MoodComponent {
  return { id, label: MOOD_LABELS[id], score: null, reading, asOf: null }
}

export function combineMood(components: MoodComponent[], vix: ClosePoint[], fetchedAt: string): MarketMoodPayload {
  const scored = components.filter((component) => component.score !== null)
  const score = scored.length ? Math.round(scored.reduce((sum, component) => sum + component.score!, 0) / scored.length) : null
  const dates = scored.map((component) => component.asOf!).sort()
  const last = vix.at(-1), previous = vix.at(-2)
  return {
    score,
    band: score === null ? null : moodBand(score),
    asOf: dates.at(-1) ?? null,
    vix: last ? { value: last.close, change: previous ? last.close - previous.close : null, asOf: last.date } : null,
    components,
    fetchedAt,
  }
}
