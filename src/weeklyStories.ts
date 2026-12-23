import { isCalendarDate } from './fundBusinessDays'
import { calculateHoldingMarketMoves, holdingMovePeriod, uniqueMarketHoldings, type HoldingPriceHistories } from './holdingMarketMoves'
import type { InvestmentSnapshot } from './investmentWorkspace'
import type { MarketStory } from './marketStories'
import type { StoryEdition } from './recapSchedule'
import { quoteKey, signedCurrency } from './valuation'

export type WeeklyStoryContent = {
  sectors: { label: string; change: number; changePct: number }[]
  net: number
  covered: number
  total: number
  from: string
  through: string
}

const DAY = 86_400_000
const tone = (value: number) => value > 0 ? 'positive' as const : value < 0 ? 'negative' as const : 'neutral' as const
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

function sectorStory(snapshot: InvestmentSnapshot, histories: HoldingPriceHistories, edition: StoryEdition): MarketStory | undefined {
  const stocks = snapshot.positions.filter((position) => position.type === 'stock')
  const result = calculateHoldingMarketMoves(stocks, {}, histories, edition.from, edition.through)
  const rows = result.rows.filter((row) => row.through >= edition.from).flatMap((row) => {
    const matches = stocks.filter((position) => quoteKey(position) === row.key)
    const sectors = new Set(matches.map((position) => position.sector?.trim()))
    const sector = sectors.size === 1 ? [...sectors][0] : undefined
    if (!sector || /^(unclassified|unknown|other|equity|stocks?|n\/?a)$/i.test(sector)) return []
    const prices = new Map((histories[row.key] ?? []).filter((point) => isCalendarDate(point.date) && point.date <= edition.through && Number.isFinite(point.close) && point.close >= 0).map((point) => [point.date, point.close]))
    return [{ ...row, sector, prices }]
  })
  if (!rows.length) return
  const dates = [...rows[0].prices.keys()].filter((date) => rows.every((row) => row.prices.has(date))).sort()
  const opening = dates.filter((date) => date < edition.from && date >= shift(edition.from, -8) && rows.every((row) => row.prices.get(date)! > 0)).slice(-1)[0]
  const closing = dates.filter((date) => date >= edition.from).slice(-1)[0]
  if (!opening || !closing || closing < shift(edition.through, -7)) return
  const sectors = new Map<string, { opening: number; change: number }>()
  for (const row of rows) {
    const ordered = [...row.prices].filter(([date]) => date >= opening && date <= closing).sort(([a], [b]) => a.localeCompare(b))
    if (ordered.some(([date, price], index) => index > 0 && Date.parse(date) - Date.parse(ordered[index - 1][0]) <= 4 * DAY && ordered[index - 1][1] > 0 && Math.abs(price / ordered[index - 1][1] - 1) > .25)) return
    const current = sectors.get(row.sector) ?? { opening: 0, change: 0 }
    current.opening += row.quantity * row.prices.get(opening)!
    current.change += row.quantity * (row.prices.get(closing)! - row.prices.get(opening)!)
    sectors.set(row.sector, current)
  }
  const contributions = [...sectors].filter(([, values]) => values.opening > 0 && values.change !== 0)
    .map(([label, values]) => ({ label, change: values.change, changePct: values.change / values.opening * 100 }))
    .filter((row) => Number.isFinite(row.change) && Number.isFinite(row.changePct))
  if (contributions.length < 2) return
  const net = contributions.reduce((sum, row) => sum + row.change, 0)
  if (!Number.isFinite(net)) return
  const leader = [...contributions].sort((a, b) => net < 0 ? a.change - b.change : b.change - a.change)[0]
  const ranked = [leader, ...contributions.filter((row) => row !== leader).sort((a, b) => Math.abs(b.change) - Math.abs(a.change))].slice(0, 3)
  return {
    id: `weekly-sectors:${edition.key}`, kind: 'weekly-sectors', eyebrow: 'Weekly sector drivers',
    title: `${leader.label} ${net < 0 ? 'weighed on the week.' : 'led the week.'}`,
    metric: signedCurrency(net), metricLabel: 'Net price move in classified stocks', tone: tone(net), rows: [],
    weekly: { sectors: ranked, net, covered: rows.length, total: uniqueMarketHoldings(stocks).length, from: opening, through: closing },
    note: `Current stock quantities at matching ${opening} and ${closing} closes. These are contributions from your stocks, not sector indices.`,
    actionLabel: 'Explore sector movements', target: 'insights', from: opening, through: closing,
  }
}

export function buildWeeklyStories(snapshot: InvestmentSnapshot, histories: HoldingPriceHistories, edition: StoryEdition): MarketStory[] {
  if (edition.id !== 'weekly' || !holdingMovePeriod('custom', edition.from, edition.through)) return []
  const sectors = sectorStory(snapshot, histories, edition)
  return sectors ? [sectors] : []
}
