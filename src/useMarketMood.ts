import { useCallback, useEffect, useState } from 'react'
import type { MarketMoodPayload } from './marketMood'

// End-of-day inputs change at most a few times a day, so one shared reading serves every screen for a while.
const REUSE_MS = 15 * 60_000
// Screens share this request, so one that never answers would keep all of them loading.
const REQUEST_TIMEOUT_MS = 15_000

let cached: { payload: MarketMoodPayload; at: number } | null = null
let pending: Promise<MarketMoodPayload> | null = null

function loadMarketMood(): Promise<MarketMoodPayload> {
  if (cached && Date.now() - cached.at < REUSE_MS) return Promise.resolve(cached.payload)
  pending ??= fetch('/api/marketMood', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .then(async (response) => {
      if (!response.ok) throw new Error('Market mood is unavailable.')
      const payload = await response.json() as MarketMoodPayload
      cached = { payload, at: Date.now() }
      return payload
    })
    .finally(() => { pending = null })
  return pending
}

export function resetMarketMoodCache() {
  cached = null
  pending = null
}

export function useMarketMood(enabled: boolean) {
  const [mood, setMood] = useState<MarketMoodPayload | null>(() => cached?.payload ?? null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let active = true
    setFailed(false)
    loadMarketMood().then((payload) => { if (active) setMood(payload) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [enabled, attempt])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { mood, loading: enabled && !mood && !failed, failed: enabled && failed && !mood, retry }
}
