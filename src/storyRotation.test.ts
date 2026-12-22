import { describe, expect, it } from 'vitest'
import { rotateStories } from './storyRotation'

const stories = ['lead', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'close']
const pick = (date: string, limit = 5) => rotateStories(stories, (story) => story === 'lead' || story === 'close', (story) => story, date, limit)

describe('story rotation', () => {
  it('keeps required slides and the reading order within the limit', () => {
    const chosen = pick('2026-12-22')
    expect(chosen).toHaveLength(5)
    expect(chosen[0]).toBe('lead')
    expect(chosen.at(-1)).toBe('close')
    expect(chosen).toEqual(stories.filter((story) => chosen.includes(story)))
    expect(pick('2026-12-22')).toEqual(chosen)
  })

  it('shows every optional slide before the rotation comes round again', () => {
    for (const first of [22, 25, 28]) {
      const seen = new Set([0, 1, 2].flatMap((day) => pick(`2026-12-${first + day}`)))
      expect([...seen].sort()).toEqual([...stories].sort())
    }
  })

  it('returns everything when it fits, and only required slides when they fill the limit', () => {
    expect(pick('2026-12-22', 20)).toEqual(stories)
    expect(pick('2026-12-22', 1)).toEqual(['lead', 'close'])
  })
})
