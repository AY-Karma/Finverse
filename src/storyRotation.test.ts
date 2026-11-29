import { expect, it } from 'vitest'
import { rotateStories } from './storyRotation'

it('keeps required slides, rotates the rest by day and preserves reading order', () => {
  const stories = ['lead', 'a', 'b', 'c', 'd', 'e', 'close'].map((id) => ({ id }))
  const required = (story: { id: string }) => story.id === 'lead' || story.id === 'close'
  const monday = rotateStories(stories, required, 'weekly:2026-11-30', 4)
  expect(monday).toHaveLength(4)
  expect(monday[0].id).toBe('lead')
  expect(monday.at(-1)?.id).toBe('close')
  expect(rotateStories(stories, required, 'weekly:2026-11-30', 4)).toEqual(monday)
  const days = new Set(Array.from({ length: 10 }, (_, day) => rotateStories(stories, required, `weekly:2026-12-${day + 1}`, 4).map((story) => story.id).join()))
  expect(days.size).toBeGreaterThan(1)
  expect(rotateStories(stories, required, 'seed', 20)).toEqual(stories)
})
