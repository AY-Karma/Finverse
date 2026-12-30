import { useEffect, useRef, useState } from 'react'
import { isMarketOpen } from './live'
import { lastRegularClose } from './marketCalendar'
import type { LiveQuote } from './types'
import { watchSecurityKey, type WatchSecurity } from './watchSecurity'
import { fetchWatchQuote } from './watchSecuritySearch'

const STOCK_REFRESH_MS = 5 * 60_000
// Closing prices settle some minutes after 15:30, and the provider can serve a copy up to five minutes old.
const CLOSE_SETTLE_MS = 20 * 60_000

/** NSE prices move only while the market is open; once shut, one quote fetched after the close has settled is final. */
function stockDue(known: LiveQuote | undefined): boolean {
  return isMarketOpen() || !known?.fetchedAt || known.fetchedAt < lastRegularClose(new Date()) + CLOSE_SETTLE_MS
}

/** Quotes for watched securities the user does not own, keyed by watchSecurityKey. Previous quotes are kept when a refresh fails. */
export function useWatchQuotes(securities: WatchSecurity[], enabled: boolean, now: number, refreshRevision: number): Record<string, LiveQuote> {
  const [quotes, setQuotes] = useState<Record<string, LiveQuote>>({})
  const quotesRef = useRef(quotes)
  quotesRef.current = quotes
  const handledRefresh = useRef(refreshRevision)
  const signature = securities.map(watchSecurityKey).sort().join(',')
  const slot = Math.floor(now / STOCK_REFRESH_MS)

  useEffect(() => {
    if (!enabled || !signature || document.visibilityState === 'hidden') return
    const manual = handledRefresh.current !== refreshRevision
    handledRefresh.current = refreshRevision
    const controller = new AbortController()
    const wanted = new Map(securities.map((security) => [watchSecurityKey(security), security]))
    void (async () => {
      const fetched: Record<string, LiveQuote> = {}
      const due = [...wanted].filter(([key, security]) => {
        // Funds answer from their saved NAV unless a newer one could be out.
        return security.kind === 'fund' || manual || stockDue(quotesRef.current[key])
      })
      // Requests started together are batched into one call.
      await Promise.all(due.map(async ([key, security]) => {
        const quote = await fetchWatchQuote(security, controller.signal)
        if (quote) fetched[key] = quote
      }))
      setQuotes((current) => Object.fromEntries(Object.entries({ ...current, ...fetched }).filter(([key]) => wanted.has(key))))
    })().catch(() => {})
    return () => controller.abort()
  }, [signature, enabled, slot, refreshRevision])

  return quotes
}
