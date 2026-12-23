import { storyEditions, type StoryEdition } from '../recapSchedule'
import type { MarketBriefingStory } from '../marketBriefing'
import { useStore } from '../useStore'
import { useMarketMood } from '../useMarketMood'
import { usePeriodPositioning } from '../usePeriodPositioning'
import { positioningPeriod } from '../periodPositioning'
import { useStoryHistory } from './useStoryHistory'
import { useMarketBriefing } from './useMarketBriefing'

type EditionData = {
  history: ReturnType<typeof useStoryHistory>
  news: ReturnType<typeof useMarketBriefing>
  positioning: ReturnType<typeof usePeriodPositioning>
  mood: ReturnType<typeof useMarketMood>
}

export type PreparedHighlights = Record<StoryEdition['id'], EditionData>

const NO_POSITIONS: ReturnType<typeof useStore>['positions'] = []
const NO_NEWS = { items: [] as MarketBriefingStory[], loading: false, ready: true, failed: false, retry: () => {} }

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
  const mood = useMarketMood(allowed)
  const portfolioPositioning = usePeriodPositioning(positioningPeriod(portfolio, today), allowed)
  const weeklyPositioning = usePeriodPositioning(weekly ? positioningPeriod(weekly, today) : null, allowed)
  const monthlyPositioning = usePeriodPositioning(monthly ? positioningPeriod(monthly, today) : null, allowed)

  return {
    portfolio: { history, news: NO_NEWS, positioning: portfolioPositioning, mood },
    weekly: { history, news: weeklyNews, positioning: weeklyPositioning, mood },
    monthly: { history, news: monthlyNews, positioning: monthlyPositioning, mood },
  }
}
