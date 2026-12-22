/** Stable string hash, so the order of rotating slides is the same on every open. */
function hash(text: string) {
  let value = 2166136261
  for (const character of text) value = Math.imul(value ^ character.charCodeAt(0), 16777619)
  return value >>> 0
}

/**
 * Keep required slides and fill up to `limit` with a window of the optional ones. The window moves on by its own
 * length each day, so every optional slide appears before any repeats. The original reading order is kept.
 */
export function rotateStories<T>(stories: T[], isRequired: (story: T) => boolean, name: (story: T) => string, date: string, limit: number): T[] {
  const required = stories.filter(isRequired)
  const optional = stories.filter((story) => !isRequired(story)).sort((a, b) => hash(name(a)) - hash(name(b)))
  const slots = Math.min(optional.length, Math.max(0, limit - required.length))
  const start = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000) * slots
  const chosen = new Set([...required, ...Array.from({ length: slots }, (_, index) => optional[(start + index) % optional.length])])
  return stories.filter((story) => chosen.has(story))
}
