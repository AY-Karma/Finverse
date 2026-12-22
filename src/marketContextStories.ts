import { dateFormatter, formatWhole } from './formatters'
import type { InvestmentSnapshot } from './investmentWorkspace'
import type { MarketMoodPayload, MoodBand } from './marketMood'
import type { MarketStory } from './marketStories'
import { positioningTitle, type PeriodPositioning } from './periodPositioning'
import { formatPercent } from './valuation'

const shortDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))

/** FII and DII index-futures positioning with India VIX across the period. Public market data, shown under privacy too. */
export function positioningStory(data: PeriodPositioning | undefined, label: string): MarketStory | undefined {
  const last = data?.sessions.at(-1)
  if (!data || !last) return undefined
  return {
    id: `positioning:${data.from}:${data.through}`, kind: 'positioning', eyebrow: `${label} · FII, DII and India VIX`, title: positioningTitle(data),
    metric: '', metricLabel: '', tone: 'neutral', rows: [], positioning: data,
    note: `NSE participant-wise open interest in index futures, ${data.sessions.length} sessions${data.vix.length ? '; India VIX closes' : ''}.`,
    actionLabel: '', target: 'overview', from: data.from, through: data.through,
  }
}

const MOOD_TITLES: Record<MoodBand, string> = {
  'extreme-fear': 'Fear runs deep',
  fear: 'The market is nervous',
  neutral: 'The market is undecided',
  greed: 'Greed has the upper hand',
  'extreme-greed': 'Greed is running hot',
}

/** The current fear-to-greed reading and the inputs pulling it each way. */
export function moodStory(mood: MarketMoodPayload | null | undefined, label: string): MarketStory | undefined {
  if (!mood || mood.score === null || !mood.band || mood.components.filter((component) => component.score !== null).length < 3) return undefined
  return {
    id: `mood:${mood.asOf ?? mood.fetchedAt}`, kind: 'mood', eyebrow: `${label} · Market mood`, title: MOOD_TITLES[mood.band],
    metric: '', metricLabel: mood.asOf ? `Fear to greed · session ${shortDate(mood.asOf)}` : 'Fear to greed', tone: 'neutral', rows: [], mood,
    note: 'Five public inputs, equally weighted. A sentiment reading, not a forecast.', actionLabel: '', target: 'overview',
  }
}

const storyTone = (value: number | null) => value === null || value === 0 ? 'neutral' as const : value > 0 ? 'positive' as const : 'negative' as const

const TYPE_LABELS: Record<string, string> = { stock: 'Stocks', etf: 'ETFs', 'mutual-fund': 'Mutual funds' }

/** How current value splits across stocks, ETFs and mutual funds. Percentages only; stock sectors have their own slide. */
export function exposureStory(snapshot: InvestmentSnapshot, label: string): MarketStory | undefined {
  const total = snapshot.contributions.reduce((sum, item) => sum + (item.priced ? item.value : 0), 0)
  if (!(total > 0)) return undefined
  const groups = new Map<string, { value: number; pnl: number; cost: number }>()
  for (const item of snapshot.contributions) {
    if (!item.priced) continue
    const name = TYPE_LABELS[item.type] ?? 'Other'
    const group = groups.get(name) ?? { value: 0, pnl: 0, cost: 0 }
    group.value += item.value
    if (item.pnl !== null) { group.pnl += item.pnl; group.cost += item.value - item.pnl }
    groups.set(name, group)
  }
  // Each type carries its share of value and its unrealised return on cost, so the slide shows size and health together.
  const rows = [...groups].map(([name, group]) => {
    // Rounded first, so a return shown as 0.00% is never coloured as a gain or a loss.
    const returnPct = group.cost > 0 ? Math.round(group.pnl / group.cost * 1e4) / 100 : null
    return { label: name, value: `${formatWhole(group.value / total * 100)}%`, amount: group.value / total * 100,
      tone: storyTone(returnPct),
      ...(returnPct === null ? {} : { detail: returnPct === 0 ? '0.00%' : formatPercent(returnPct) }) }
  }).filter((row) => row.amount > 0).sort((a, b) => b.amount - a.amount)
  if (rows.length < 2) return undefined
  const [lead] = rows
  return {
    id: `exposure:${rows.map((row) => `${row.label}:${Math.round(row.amount)}`).join('|')}`, kind: 'exposure', eyebrow: `${label} · Exposure`,
    title: `${lead.label} hold ${lead.value} of your money`, metric: '', metricLabel: snapshot.contributions.length > 5 ? `Your five largest holdings make up ${formatWhole(snapshot.topFiveWeight)}%` : '',
    tone: 'neutral', rows, note: 'Share of current priced value.', actionLabel: 'Open insights', target: 'insights',
  }
}
