import { useEffect, type ReactNode } from 'react'

export const NAVIGATE_ANCHOR_EVENT = 'finverse:navigate-anchor'
/** Links into Monitor (for example from Overview notifications) bring one of these cards into view. */
const ANCHORS: Record<string, string> = { 'monitor-economy': 'monitor-calendar', 'monitor-reminders': 'monitor-reminders', 'monitor-watch-rules': 'monitor-watch-rules' }

function reveal(anchor: string) {
  const id = ANCHORS[anchor]
  if (!id) return
  window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }))
}

/** Scrolls to the card an in-app link asks for, on arrival and while Monitor is already open. */
export function useMonitorAnchors() {
  useEffect(() => {
    reveal(window.location.hash.slice(1))
    const onAnchor = (event: Event) => reveal((event as CustomEvent<string>).detail)
    window.addEventListener(NAVIGATE_ANCHOR_EVENT, onAnchor)
    return () => window.removeEventListener(NAVIGATE_ANCHOR_EVENT, onAnchor)
  }, [])
}

export function MonitorCalendar({ children }: { children: ReactNode }) {
  return <section className="mp-panel mc-panel" id="monitor-calendar" aria-labelledby="monitor-calendar-heading">
    <div className="mc-head"><h2 className="mc-heading" id="monitor-calendar-heading">Economic calendar</h2></div>
    <div className="mc-body">{children}</div>
  </section>
}
