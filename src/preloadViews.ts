import type { View } from './useStore'
import { buildNextFormatter } from './formatters'
import { loadView } from './viewModules'

const START_DELAY_MS = 1_500
// Opened through the service worker (public/sw.js) the screens are already on the device, so nothing competes for the
// network. Only where the browser can say it is idle: Safari cannot, and must not stutter just after opening.
const SAVED_START_DELAY_MS = 200

const idle = () => new Promise<void>((resolve) => {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 2_000 })
  else window.setTimeout(resolve, 100)
})

const QUIET_MS = 1_000
const INPUT = ['scroll', 'pointerdown', 'touchmove', 'keydown'] as const

/** Resolves once nobody has touched, scrolled or typed for a second, so work that takes a whole frame is not felt. */
async function quiet(stopped: () => boolean): Promise<void> {
  let last = performance.now()
  const note = () => { last = performance.now() }
  INPUT.forEach((type) => window.addEventListener(type, note, { capture: true, passive: true }))
  for (let wait = QUIET_MS; wait > 0 && !stopped(); wait = last + QUIET_MS - performance.now()) await new Promise((resolve) => window.setTimeout(resolve, wait))
  INPUT.forEach((type) => window.removeEventListener(type, note, { capture: true }))
  if (!stopped()) await idle()
}

/** Builds the formatters the other screens use, a few milliseconds at a time, so opening one does not wait for them. */
async function prepareFormatters(stopped: () => boolean): Promise<void> {
  for (let more = true; more;) {
    await idle()
    const start = performance.now()
    while (more && !stopped() && performance.now() - start < 4) more = buildNextFormatter()
    if (stopped()) return
  }
}

/**
 * Loads the other screens one at a time while the page is idle, so navigation is instant without slowing the first
 * screen. `onReady` runs once they are done and the page is left alone for a moment.
 */
export function preloadViewsWhenIdle(views: readonly View[], onReady?: () => void): () => void {
  let stopped = false
  void prepareFormatters(() => stopped)
  // With data saver on, a screen loads when its button is touched or opened.
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return () => { stopped = true }
  const timer = window.setTimeout(async () => {
    for (const view of views) {
      await idle()
      if (stopped) return
      await loadView(view).catch(() => { /* Opening the screen retries it. */ })
    }
    await prepareFormatters(() => stopped)
    if (stopped || !onReady) return
    await quiet(() => stopped)
    if (!stopped) onReady()
  }, navigator.serviceWorker?.controller && typeof window.requestIdleCallback === 'function' ? SAVED_START_DELAY_MS : START_DELAY_MS)
  return () => { stopped = true; window.clearTimeout(timer) }
}
