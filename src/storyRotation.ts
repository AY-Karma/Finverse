/** Stable string hash so a day's rotation is the same on every open. */
function hash(text: string) {
  let value = 2166136261
  for (const character of text) value = Math.imul(value ^ character.charCodeAt(0), 16777619)
  return value >>> 0
}

/**
 * Keep required slides, fill up to `limit` with optional ones in an order that changes with `seed` (the edition and day),
 * then restore the original reading order.
 */
export function rotateStories<T extends { id: string }>(stories: T[], isRequired: (story: T) => boolean, seed: string, limit: number): T[] {
  const required = stories.filter(isRequired)
  const optional = stories.filter((story) => !isRequired(story)).sort((a, b) => hash(`${seed}:${a.id}`) - hash(`${seed}:${b.id}`))
  const chosen = new Set([...required, ...optional].slice(0, Math.max(limit, required.length)))
  return stories.filter((story) => chosen.has(story))
}
