import { HEALTH_REFERENCE_TTL, parseHealthReference, type HealthReference } from './healthReferenceProtocol'
import { createSharedRequest } from './sharedRequest'

const shared = createSharedRequest<HealthReference>()
const SESSION_KEY = 'finverse:health-reference:v1'
const MAX_REFERENCE_LENGTH = 1_000_000
let cached: { at: number; reference: HealthReference } | null = null
let restored = false

/** Only public NSE data is stored, without holdings or account identifiers. */
export function getCachedHealthReference(): HealthReference | null {
  if (!restored) {
    restored = true
    try {
      const text = sessionStorage.getItem(SESSION_KEY)
      const stored = text && text.length <= MAX_REFERENCE_LENGTH ? JSON.parse(text) : null
      if (typeof stored?.at === 'number') cached = { at: stored.at, reference: parseHealthReference(stored.reference) }
    } catch { /* Storage is optional; fetch a fresh reference when unavailable or invalid. */ }
  }
  return cached && Date.now() >= cached.at && Date.now() - cached.at < HEALTH_REFERENCE_TTL ? cached.reference : null
}

/** The same request for everyone: it sends no holdings or account identifiers. */
export function loadHealthReference(signal?: AbortSignal): Promise<HealthReference> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  const existing = getCachedHealthReference()
  if (existing) return Promise.resolve(existing)
  return shared('health-reference', async (requestSignal) => {
    const response = await fetch('/api/healthReference', { signal: AbortSignal.any([requestSignal, AbortSignal.timeout(12_000)]) })
    if (!response.ok) throw new Error('NSE reference data is temporarily unavailable.')
    const text = await response.text()
    if (text.length > MAX_REFERENCE_LENGTH) throw new Error('The NSE reference was too large.')
    const reference = parseHealthReference(JSON.parse(text))
    // Half an answer is shown but not kept, so the missing half is asked for again next time.
    if (reference.flags && reference.earnings) {
      cached = { at: Date.now(), reference }
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(cached)) } catch { /* In-memory reuse still works when storage is full. */ }
    }
    return reference
  }, signal)
}
