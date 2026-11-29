import { storyEditions, type StoryEdition } from '../recapSchedule'
import type { MarketBriefingStory } from '../marketBriefing'
import type { MarketEventsFeed } from '../marketEvents'
import { useStore } from '../useStore'
import { useMarketEvents } from '../useMarketEvents'
import { useMarketMood } from '../useMarketMood'
import { usePeriodPositioning } from '../usePeriodPositioning'
import { positioningPeriod } from '../periodPositioning'
import { useStoryHistory } from './useStoryHistory'
import { useMarketBriefing } from './useMarketBriefing'

type EditionData = {
  history: ReturnType<typeof useStoryHistory>
  news: ReturnType<typeof useMarketBriefing>
  events: ReturnType<typeof useMarketEvents>
  positioning: ReturnType<typeof usePeriodPositioning>
  mood: ReturnType<typeof useMarketMood>
}

export type PreparedHighlights = Record<StoryEdition['id'], EditionData>

const NO_POSITIONS: ReturnType<typeof useStore>['positions'] = []
const NO_NEWS = { items: [] as MarketBriefingStory[], loading: false, ready: true, failed: false, retry: () => {} }
const NO_EVENTS = { feed: { events: [], issues: [], fetchedAt: 0 } as MarketEventsFeed, loading: false, pending: false, ready: true, refresh: () => {} }

/** Prepare available editions outside the viewer so opening it reuses their data. */
export function usePreparedHighlights(today: string, enabled: boolean): PreparedHighlights {
  const editions = storyEditions(today)
  const { positions, settings } = useStore()
  const allowed = enabled && settings.allowExternalData && positions.length > 0
  const portfolio = editions[0]
  const weekly = editions.find((edition) => edition.id === 'weekly')
  const monthly = editions.find((edition) => edition.id === 'monthly')
  const historyEdition = {
    ...portfolio,
    from: editions.reduce((from, edition) => edition.from < from ? edition.from : from, portfolio.from),
    through: editions.reduce((through, edition) => edition.through > through ? edition.through : through, portfolio.through),
  }
  const history = useStoryHistory(allowed && !settings.hideValues ? positions : NO_POSITIONS, allowed && !settings.hideValues, today, historyEdition)
  const newsPositions = allowed && !settings.hideValues ? positions : NO_POSITIONS
  const weeklyNews = useMarketBriefing(weekly ?? portfolio, newsPositions, allowed && !!weekly)
  const monthlyNews = useMarketBriefing(monthly ?? portfolio, newsPositions, allowed && !!monthly)
  const events = useMarketEvents(allowed ? positions : NO_POSITIONS, allowed && !!weekly, settings.hideValues)
  const mood = useMarketMood(allowed)
  const portfolioPositioning = usePeriodPositioning(positioningPeriod(portfolio, today), allowed)
  const weeklyPositioning = usePeriodPositioning(weekly ? positioningPeriod(weekly, today) : null, allowed)
  const monthlyPositioning = usePeriodPositioning(monthly ? positioningPeriod(monthly, today) : null, allowed)

  return {
    portfolio: { history, news: NO_NEWS, events: NO_EVENTS, positioning: portfolioPositioning, mood },
    weekly: { history, news: weeklyNews, events, positioning: weeklyPositioning, mood },
    monthly: { history, news: monthlyNews, events: NO_EVENTS, positioning: monthlyPositioning, mood },
  }
}
