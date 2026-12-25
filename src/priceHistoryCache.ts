const PREFIX = 'finverse:history:'

/** Reads only the timestamp, so sweeping a full cache does not parse years of prices. */
function savedAt(raw: string | null): number {
  const match = raw?.slice(-40).match(/"at":(\d+)\}$/) ?? raw?.match(/"at":(\d+)/)
  return match ? Number(match[1]) : 0
}

function entries(): { key: string; at: number }[] {
  const found: { key: string; at: number }[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key?.startsWith(PREFIX)) found.push({ key, at: savedAt(localStorage.getItem(key)) })
  }
  return found
}

/** Expired prices are never read again but still count against the browser's storage limit. */
export function dropExpiredPriceHistory(maxAgeMs: number, now = Date.now()): void {
  for (const { key, at } of entries()) if (now - at > maxAgeMs) localStorage.removeItem(key)
}

/** Frees the older half of saved prices. Returns false when there was nothing to free. */
export function dropOldestPriceHistory(): boolean {
  const oldest = entries().sort((a, b) => a.at - b.at)
  for (const { key } of oldest.slice(0, Math.ceil(oldest.length / 2))) localStorage.removeItem(key)
  return oldest.length > 0
}

/** Saves the user's own data; downloaded prices make room for it when storage is full. */
export function setItemOverPriceHistory(key: string, raw: string): void {
  try {
    localStorage.setItem(key, raw)
  } catch (error) {
    const cached = entries()
    // The launch screen is only a copy, so it goes too (launchScreen.ts).
    if (localStorage.getItem('finverse:launch-screen:v1') !== null) cached.push({ key: 'finverse:launch-screen:v1', at: 0 })
    if (!cached.length) throw error
    for (const entry of cached) localStorage.removeItem(entry.key)
    localStorage.setItem(key, raw)
  }
}
