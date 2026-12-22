import type { View } from './useStore'
import { loadView } from './viewModules'

const START_DELAY_MS = 1_500

/** Loads the other screens one at a time while the page is idle, so navigation is instant without slowing the first screen. */
export function preloadViewsWhenIdle(views: readonly View[]): () => void {
  // With data saver on, a screen loads when its button is touched or opened.
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return () => {}
  let stopped = false
  const idle = () => new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 2_000 })
    else window.setTimeout(resolve, 100)
  })
  const timer = window.setTimeout(async () => {
    for (const view of views) {
      await idle()
      if (stopped) return
      await loadView(view).catch(() => { /* Opening the screen retries it. */ })
    }
  }, START_DELAY_MS)
  return () => { stopped = true; window.clearTimeout(timer) }
}
