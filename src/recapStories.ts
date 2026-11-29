import { numberFormatter } from './formatters'
import { calculateHoldingMarketMoves, holdingMovePeriod, holdingMoveToday, type HoldingMarketMove, type HoldingPriceHistories } from './holdingMarketMoves'
import type { InvestmentSnapshot } from './investmentWorkspace'
import { buildMarketStories, type MarketStory, type MarketStoryBenchmark, type MarketStoryRow } from './marketStories'
import type { MarketMoodPayload } from './marketMood'
import type { PeriodPositioning } from './periodPositioning'
import { exposureStory, moodStory, positioningStory } from './marketContextStories'
import { buildPeriodInsights } from './periodStoryInsights'
import type { StoryEdition } from './recapSchedule'
import { compareStatements } from './statementChanges'
import { formatPercent } from './valuation'
import type { MarketEvent } from './marketEvents'
import { buildWeeklyStories } from './weeklyStories'

const tone = (value: number) => value > 0 ? 'positive' as const : value < 0 ? 'negative' as const : 'neutral' as const

function folioUpdates(snapshot: InvestmentSnapshot, edition: StoryEdition): MarketStory | undefined {
  if (edition.id !== 'monthly') return
  const rows: MarketStoryRow[] = []
  for (const folio of snapshot.folios) {
    const at = folio.operationAt ?? folio.importedAt
    const date = folio.statement?.statementDate ?? (Number.isFinite(at) ? holdingMoveToday(at) : '')
    if (!date || date < edition.from || date > edition.through) continue
    if (!folio.previousRevision) {
      if (folio.lastOperation === 'added') rows.push({ label: folio.name, value: 'Folio added', amount: 1, tone: 'positive' })
      continue
    }
    const changes = compareStatements(folio.previousRevision.positions, folio.positions).changes
      .filter((change) => change.kind !== 'valuation' || change.before?.invested !== change.after?.invested)
    for (const change of changes) {
      const before = change.before?.quantity ?? 0
      const after = change.after?.quantity ?? 0
      rows.push({
        label: change.after?.label ?? change.before!.label,
        value: change.kind === 'added' ? 'Added' : change.kind === 'removed' ? 'Removed' : change.kind === 'quantity' ? 'Quantity updated' : 'Cost updated',
        detail: change.kind === 'valuation' ? undefined : `${numberFormatter({ maximumFractionDigits: 6 }).format(before)} → ${numberFormatter({ maximumFractionDigits: 6 }).format(after)} units`,
        amount: Math.abs(after - before), tone: change.kind === 'added' ? 'positive' : change.kind === 'removed' ? 'negative' : 'neutral',
      })
    }
  }
  if (!rows.length) return
  return {
    id: `updates:${edition.key}`, kind: 'updates', eyebrow: 'Monthly · Saved statement changes', title: 'Your folio, refreshed.',
    metric: String(rows.length), metricLabel: `Recorded update${rows.length === 1 ? '' : 's'}`, tone: 'neutral', rows: rows.slice(0, 3),
    note: 'Changes between saved statements, not a record of trades.', actionLabel: 'View portfolio', target: 'overview',
  }
}

function performanceStory(kind: 'winners' | 'laggards', moves: HoldingMarketMove[], histories: HoldingPriceHistories, edition: StoryEdition): MarketStory {
  const positive = kind === 'winners'
  const ranked = moves.filter((row) => positive ? row.changePct > 0 : row.changePct < 0)
    .sort((a, b) => positive ? b.changePct - a.changePct : a.changePct - b.changePct)
  const leader = ranked[0]
  const points = leader ? (histories[leader.key] ?? []).filter((point) => point.date >= leader.from && point.date <= leader.through && Number.isFinite(point.close) && point.close >= 0)
    .sort((a, b) => a.date.localeCompare(b.date)).map((point) => point.close) : []
  return {
    id: `${kind}:${edition.key}`, kind, eyebrow: `${edition.label} · Holding price moves`, title: positive ? 'Your top performers.' : 'Your worst performers.',
    metric: leader ? formatPercent(leader.changePct) : '',
    metricLabel: leader?.label ?? (moves.length ? positive ? 'No positive price moves this period.' : 'No negative price moves this period.' : 'Period prices are unavailable.'),
    tone: leader ? positive ? 'positive' : 'negative' : 'neutral',
    rows: ranked.slice(1, 3).map((row) => ({ label: row.label, value: formatPercent(row.changePct), amount: row.changePct, tone: tone(row.changePct) })),
    chart: points, note: 'Ranked by price change over the recap period, not total investment return.', actionLabel: 'Explore holdings', target: 'insights',
    from: edition.from, through: edition.through,
  }
}

export interface StoryExtras {
  positioning?: PeriodPositioning
  mood?: MarketMoodPayload | null
  benchmarks?: MarketStoryBenchmark[]
}

const present = (stories: (MarketStory | undefined)[]) => stories.filter((story): story is MarketStory => !!story)
const withLeader = (story: MarketStory) => story.metric ? story : undefined

/** Market-wide slides that need no holdings: index moves, mood, then FII/DII positioning and India VIX as the closer. */
function marketStories(snapshot: InvestmentSnapshot, histories: HoldingPriceHistories, edition: StoryEdition, today: string, extras: StoryExtras, recap: boolean) {
  const label = recap ? `${edition.label} recap` : edition.label
  const market = recap ? buildMarketStories(snapshot, histories, today, extras.benchmarks ?? [], { from: edition.from, through: edition.through, label: edition.label })
    .filter((story) => story.kind === 'market') : []
  // Mood is a current reading, so only the month-to-date Portfolio edition carries it; recaps describe a completed period.
  return present([...market, recap ? undefined : moodStory(extras.mood, label), positioningStory(extras.positioning, label)])
}

/** The month-to-date Portfolio edition: holding insights first, then exposure, performers and the market. */
export function buildPortfolioStories(snapshot: InvestmentSnapshot, histories: HoldingPriceHistories, edition: StoryEdition, today: string, extras: StoryExtras = {}): MarketStory[] {
  const base = buildMarketStories(snapshot, histories, edition.through, extras.benchmarks ?? [])
  if (!base.length) return []
  const calculated = calculateHoldingMarketMoves(snapshot.positions, {}, histories, edition.from, edition.through)
  const moves = calculated.rows.filter((row) => row.through >= edition.from)
  const market = base.filter((story) => story.kind === 'market')
  return [
    ...base.filter((story) => story.kind !== 'market'),
    ...present([exposureStory(snapshot, edition.label), withLeader(performanceStory('winners', moves, histories, edition)), withLeader(performanceStory('laggards', moves, histories, edition))]),
    ...market,
    ...marketStories(snapshot, histories, edition, today, extras, false),
  ]
}

/** Completed-period insights use historical prices and recorded statement changes. */
export function buildRecapStories(snapshot: InvestmentSnapshot, histories: HoldingPriceHistories, edition: StoryEdition, today: string, hideValues = false, events: MarketEvent[] = [], extras: StoryExtras = {}): MarketStory[] {
  if (!holdingMovePeriod('custom', edition.from, edition.through) || edition.through > today) return []
  const market = marketStories(snapshot, histories, edition, today, extras, true)
  if (hideValues) return market
  if (!snapshot.positions.length) return present([folioUpdates(snapshot, edition), ...market])
  const insights = buildPeriodInsights(snapshot, histories, edition)
  // Weekly keeps its own session and sector pages; Monthly owns the performer pages.
  if (edition.id === 'weekly') return [...insights.slice(0, 1), ...buildWeeklyStories(snapshot, histories, edition, events), ...market]
  const calculated = calculateHoldingMarketMoves(snapshot.positions, {}, histories, edition.from, edition.through)
  const moves = calculated.rows.filter((row) => row.through >= edition.from)
  const updates = folioUpdates(snapshot, edition)
  return present([
    ...insights.slice(0, updates ? 1 : 2), updates, performanceStory('winners', moves, histories, edition), performanceStory('laggards', moves, histories, edition),
    ...market,
  ])
}
