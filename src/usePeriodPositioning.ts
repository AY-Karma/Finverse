import { useCallback, useEffect, useState } from 'react'
import { splitPositioning, type PeriodPositioning, type PositioningSession, type VixClose } from './periodPositioning'

type PositioningResponse = { sessions: PositioningSession[]; vix: VixClose[]; vixYear?: PeriodPositioning['vixYear'] }

// Completed periods do not change, so one response per period serves the whole visit.
const cache = new Map<string, Promise<PeriodPositioning>>()
// A request that never answers must fail, or the shared entry blocks every retry.
const REQUEST_TIMEOUT_MS = 30_000

function loadPositioning(from: string, through: string): Promise<PeriodPositioning> {
  const key = `${from}:${through}`
  let request = cache.get(key)
  if (!request) {
    request = fetch(`/api/weekPositioning?${new URLSearchParams({ from, through })}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      .then(async (response) => {
        if (!response.ok) throw new Error('FII and DII positions are unavailable.')
        const body = await response.json() as PositioningResponse
        return splitPositioning(from, through, body.sessions ?? [], body.vix ?? [], body.vixYear)
      })
    request.catch(() => cache.delete(key))
    cache.set(key, request)
  }
  return request
}

/** FII/DII index-futures positioning and India VIX for a completed period. Settles (ready) on success or failure. */
export function usePeriodPositioning(period: { from: string; through: string } | null, enabled: boolean) {
  const from = period?.from, through = period?.through
  const [state, setState] = useState<{ key: string; data?: PeriodPositioning; failed: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = enabled && from && through && from <= through ? `${from}:${through}` : null
  useEffect(() => {
    if (!key || !from || !through) return
    let active = true
    loadPositioning(from, through).then((data) => { if (active) setState({ key, data, failed: false }) }, () => { if (active) setState({ key, failed: true }) })
    return () => { active = false }
  }, [key, from, through, attempt])
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const current = state?.key === key ? state : null
  return { data: current?.data, failed: !!current?.failed, ready: !key || !!current, retry }
}
