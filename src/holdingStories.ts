import { dateFormatter, formatWhole, numberFormatter } from './formatters'
import type { HoldingMarketMove, HoldingPriceHistories } from './holdingMarketMoves'
import { instrumentLabel, shortHoldingName } from './instruments'
import type { InvestmentSnapshot } from './investmentWorkspace'
import { isRegularMarketOpen } from './marketCalendar'
import { describeComparison } from './marketComparison'
import type { MarketStory, MarketStoryBenchmark, MarketStoryRecap } from './marketStories'
import { periodCohort, type PeriodCohort } from './periodCohort'
import { quoteKey } from './valuation'

const DAY = 86_400_000
const BENCHMARK = 'NIFTY 50'
const MAX_TILES = 20
/** Smaller shares make a tile too small to read, so they are combined. */
const MIN_TILE_SHARE = .022
export const storyShortDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
const oneDecimal = (value: number) => numberFormatter({ maximumFractionDigits: 1 }).format(value)

export interface StoryCoverage { covered: number; total: number }
export interface StoryTile { label: string; value: number; changePct: number }

/** Slides about the whole set of holdings. Each answers one question the other pages do not. */
export type HoldingStoryContent =
  | { kind: 'versus'; points: { date: string; mine: number; index: number }[]; benchmark: string; gap: number; daysAhead: number; days: number; coverage: StoryCoverage }
  | { kind: 'map'; tiles: StoryTile[]; coverage: StoryCoverage }
  | { kind: 'calendar'; days: { date: string; changePct: number | null }[]; run: { length: number; from: string; through: string } | null; best: { date: string; changePct: number }; worst: { date: string; changePct: number }; coverage: StoryCoverage }
  | { kind: 'turnaround'; points: { date: string; changePct: number }[]; extreme: { date: string; changePct: number }; end: { date: string; changePct: number }; name: string }
  | { kind: 'breakeven'; rows: { label: string; reached: number; needed: number; shortfall: number }[]; below: number; priced: number }
  | { kind: 'weight'; rows: { label: string; weight: number }[] }

function story(content: HoldingStoryContent, id: string, eyebrow: string, title: string, note: string, period?: { from: string; through: string }): MarketStory {
  return { id: `${content.kind}:${id}`, kind: content.kind, eyebrow, title, metric: '', metricLabel: '', tone: 'neutral', rows: [], holding: content, note, actionLabel: 'Open insights', target: 'insights', ...period }
}

/** A ticker for stocks and ETFs, a shortened name for funds; long names fall back to `other` inside a headline. */
export function headlineName(snapshot: InvestmentSnapshot, key: string, other = 'One holding'): string {
  const position = snapshot.positions.find((item) => quoteKey(item) === key)
  const label = position ? position.type === 'mutual-fund' ? shortHoldingName(position.name) : instrumentLabel(position) : ''
  return label && label.length <= 24 ? label : other
}

const tileName = (snapshot: InvestmentSnapshot, move: HoldingMarketMove) => headlineName(snapshot, move.key, shortHoldingName(move.label))
/** Whole-portfolio claims need most of the portfolio behind them. */
const representative = (cohort: PeriodCohort) => cohort.moves.length / cohort.total >= .8

function versusStory(cohort: PeriodCohort, benchmarks: MarketStoryBenchmark[], period: MarketStoryRecap): MarketStory | undefined {
  const index = new Map(benchmarks.find((item) => item.label === BENCHMARK)?.points.filter((point) => Number.isFinite(point.close) && point.close > 0).map((point) => [point.date, point.close]))
  const dates = cohort.dates.filter((date) => index.has(date))
  // Both lines must start and finish on the same closes, or the gap compares different periods.
  if (!representative(cohort) || dates.length < 4 || dates[0] !== cohort.opening || dates[dates.length - 1] !== cohort.closing) return
  const opening = cohort.valueOn(dates[0])
  const points = dates.map((date) => ({ date, mine: (cohort.valueOn(date) / opening - 1) * 100, index: (index.get(date)! / index.get(dates[0])! - 1) * 100 }))
  if (points.some((point) => !Number.isFinite(point.mine) || !Number.isFinite(point.index))) return
  const last = points[points.length - 1]
  const daily = (before: number, after: number) => (1 + after / 100) / (1 + before / 100)
  const daysAhead = points.slice(1).filter((point, at) => daily(points[at].mine, point.mine) > daily(points[at].index, point.index)).length
  return story({ kind: 'versus', points, benchmark: BENCHMARK, gap: last.mine - last.index, daysAhead, days: points.length - 1, coverage: cohort.coverage },
    `${period.from}:${period.through}`, `${period.label} · Against the market`, `${describeComparison(last.mine, last.index, BENCHMARK).text}.`,
    "Price moves on today's quantities, from the same opening and closing dates. Not an investment return.", { from: cohort.opening, through: cohort.closing })
}

function mapStory(snapshot: InvestmentSnapshot, cohort: PeriodCohort, period: MarketStoryRecap): MarketStory | undefined {
  if (cohort.moves.length < 3) return
  const ranked = cohort.moves.filter((move) => move.value > 0).sort((a, b) => b.value - a.value)
  const total = ranked.reduce((sum, move) => sum + move.value, 0)
  const readable = Math.min(MAX_TILES - 1, ranked.filter((move) => move.value / total >= MIN_TILE_SHARE).length)
  // Combining needs at least two holdings; a single small one keeps its own name.
  const shown = ranked.length - readable > 1 ? ranked.slice(0, readable) : ranked
  const rest = ranked.slice(shown.length)
  const tiles: StoryTile[] = shown.map((move) => ({ label: tileName(snapshot, move), value: move.value, changePct: move.changePct }))
  if (rest.length) {
    const opening = rest.reduce((sum, move) => sum + move.quantity * move.openingPrice, 0)
    const value = rest.reduce((sum, move) => sum + move.value, 0)
    tiles.push({ label: `${rest.length} others`, value, changePct: (value / opening - 1) * 100 })
    tiles.sort((a, b) => b.value - a.value)
  }
  const rose = cohort.moves.filter((move) => move.change > 0).length
  const count = cohort.moves.length
  const title = rose === count ? `All ${count} holdings rose.` : rose === 0 ? `None of your ${count} holdings rose.` : `${rose} of ${count} holdings rose.`
  return story({ kind: 'map', tiles, coverage: cohort.coverage }, `${period.from}:${period.through}`, `${period.label} · Portfolio map`, title,
    'Tile size is current value; colour is the price move over the period.', { from: cohort.opening, through: cohort.closing })
}

function calendarStory(cohort: PeriodCohort, period: MarketStoryRecap): MarketStory | undefined {
  if (!representative(cohort)) return
  const common = new Set(cohort.dates)
  const days: { date: string; changePct: number | null }[] = []
  let previous = cohort.opening
  for (let at = Date.parse(`${cohort.opening}T00:00:00Z`) + DAY; at <= Date.parse(`${cohort.closing}T00:00:00Z`); at += DAY) {
    const date = new Date(at).toISOString().slice(0, 10)
    if (!isRegularMarketOpen(new Date(`${date}T06:00:00Z`))) continue
    // A missing close leaves its day and the next one blank, so two sessions never read as one move.
    const known = common.has(date) && common.has(previous)
    if (date >= period.from) days.push({ date, changePct: known ? (cohort.valueOn(date) / cohort.valueOn(previous) - 1) * 100 : null })
    previous = date
  }
  const observed = days.filter((day): day is { date: string; changePct: number } => day.changePct !== null && Number.isFinite(day.changePct))
  if (observed.length < 5 || observed.length / days.length < .8) return
  let run: { length: number; from: string; through: string } | null = null
  let start = -1
  for (const [at, day] of days.entries()) {
    if (day.changePct === null || day.changePct <= 0) { start = -1; continue }
    if (start < 0) start = at
    if (at - start + 1 > (run?.length ?? 1)) run = { length: at - start + 1, from: days[start].date, through: day.date }
  }
  const up = observed.filter((day) => day.changePct > 0).length
  const ranked = [...observed].sort((a, b) => b.changePct - a.changePct)
  return story({ kind: 'calendar', days, run, best: ranked[0], worst: ranked[ranked.length - 1], coverage: cohort.coverage }, `${period.from}:${period.through}`,
    `${period.label} · Day by day`, `You closed higher on ${up} of ${observed.length} days.`, "Daily price moves on today's quantities.", { from: cohort.opening, through: cohort.closing })
}

function turnaroundStory(snapshot: InvestmentSnapshot, cohort: PeriodCohort, period: MarketStoryRecap): MarketStory | undefined {
  const reversals = cohort.moves.flatMap((move, at) => {
    const prices = cohort.prices[at]
    const points = [...prices.keys()].filter((date) => date >= cohort.opening && date <= cohort.closing).sort()
      .map((date) => ({ date, changePct: (prices.get(date)! / move.openingPrice - 1) * 100 }))
    const end = points[points.length - 1]
    const extreme = points.reduce((far, point) => end.changePct > 0 ? point.changePct < far.changePct ? point : far : point.changePct > far.changePct ? point : far, points[0])
    // The holding must cross its opening price: clearly on one side, then clearly on the other.
    if (points.length < 5 || extreme.changePct * end.changePct >= 0) return []
    return [{ move, points, extreme, end, size: Math.min(Math.abs(extreme.changePct), Math.abs(end.changePct)) }]
  }).filter((item) => item.size >= 1).sort((a, b) => b.size - a.size)
  const [pick] = reversals
  if (!pick) return
  const name = headlineName(snapshot, pick.move.key)
  return story({ kind: 'turnaround', points: pick.points, extreme: pick.extreme, end: pick.end, name: shortHoldingName(pick.move.label) }, `${period.from}:${period.through}`,
    `${period.label} · Biggest reversal`, pick.end.changePct > 0 ? `${name} turned it around.` : `${name} gave its gains back.`,
    'Closing prices measured from the start of the period.', { from: cohort.opening, through: cohort.closing })
}

/** Period slides that need complete closing prices for one fixed set of holdings. */
export function buildHoldingStories(snapshot: InvestmentSnapshot, histories: HoldingPriceHistories, period: MarketStoryRecap, benchmarks: MarketStoryBenchmark[] = []) {
  const cohort = periodCohort(snapshot.positions, histories, period)
  if (!cohort) return {}
  return {
    versus: versusStory(cohort, benchmarks, period),
    map: mapStory(snapshot, cohort, period),
    calendar: calendarStory(cohort, period),
    turnaround: turnaroundStory(snapshot, cohort, period),
  }
}

const contributionName = (snapshot: InvestmentSnapshot, id: string, symbol: string) => {
  const position = snapshot.positions.find((item) => item.id === id)
  return position?.type === 'mutual-fund' ? shortHoldingName(position.name) : symbol
}

/** Holdings below cost, closest to recovering first. A fall needs a larger rise to undo, so the rise is what is shown. */
export function breakevenStory(snapshot: InvestmentSnapshot, label: string): MarketStory | undefined {
  const priced = snapshot.contributions.filter((item) => item.priced && item.value > 0 && item.pnl !== null)
  const rows = priced.flatMap((item) => {
    const cost = item.value - item.pnl!
    const needed = (cost / item.value - 1) * 100
    return needed >= .05 && Number.isFinite(needed) ? [{ label: contributionName(snapshot, item.id, item.symbol), reached: item.value / cost * 100, needed, shortfall: cost - item.value }] : []
  }).sort((a, b) => a.needed - b.needed)
  if (!rows.length) return
  const [closest] = rows
  return story({ kind: 'breakeven', rows: rows.slice(0, 4), below: rows.length, priced: priced.length }, rows.slice(0, 4).map((row) => `${row.label}:${oneDecimal(row.needed)}`).join('|'),
    `${label} · Back to cost`, `${closest.label.length <= 24 ? closest.label : 'One holding'} needs ${oneDecimal(closest.needed)}% to break even.`,
    'Rise needed from the current price to reach your cost, before charges and taxes.')
}

/** How far the total moves when a single holding moves 10%: weight, restated as an effect. */
export function weightStory(snapshot: InvestmentSnapshot, label: string): MarketStory | undefined {
  const priced = snapshot.contributions.filter((item) => item.priced && item.value > 0)
  const total = priced.reduce((sum, item) => sum + item.value, 0)
  if (priced.length < 3 || !(total > 0)) return
  const rows = [...priced].sort((a, b) => b.value - a.value).slice(0, 4).map((item) => ({ label: contributionName(snapshot, item.id, item.symbol), weight: item.value / total * 100 }))
  const [lead] = rows
  return story({ kind: 'weight', rows }, rows.map((row) => `${row.label}:${Math.round(row.weight)}`).join('|'), `${label} · What moves you`,
    `${lead.label.length <= 24 ? lead.label : 'One holding'} is ${formatWhole(lead.weight)}% of your portfolio.`, 'Share of current priced value. Other prices held still.')
}

/** Shown beside a figure, e.g. "6–9 Jul" or "30 Jun – 3 Jul". */
export function storyDateRange(from: string, through: string): string {
  if (from === through) return storyShortDate(from)
  return from.slice(0, 7) === through.slice(0, 7) ? `${Number(from.slice(8))}–${storyShortDate(through)}` : `${storyShortDate(from)} – ${storyShortDate(through)}`
}
