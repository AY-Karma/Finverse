import { Activity, type ComponentProps } from 'react'
import { MarketStories } from './MarketStories'
import { usePreparedHighlights } from './usePreparedHighlights'

type ViewerProps = Omit<ComponentProps<typeof MarketStories>, 'prepared' | 'today'>

/** The highlights with the data behind them. Loaded when the highlights button is touched, so opening the app never pays for it. */
export function HighlightsViewer({ today, visited, open, ...viewer }: ViewerProps & { today: string; visited: boolean; open: boolean }) {
  // Prepared outside the viewer: it starts while the finger is still down, and carries on while the viewer is closed.
  const prepared = usePreparedHighlights(today, true)
  return visited ? <Activity mode={open ? 'visible' : 'hidden'}><MarketStories {...viewer} today={today} prepared={prepared} /></Activity> : null
}
