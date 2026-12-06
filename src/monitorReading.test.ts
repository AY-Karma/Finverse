import { describe, expect, it } from 'vitest'
import type { NewsItem } from './marketNews'
import { canonicalNewsUrl, emptyMonitorReadingState, newsReadingKey, parseMonitorReadingState, rememberArticles, updateArticleReading } from './monitorReading'

const article = (patch: Partial<NewsItem> = {}): NewsItem => ({ id: 'wire:1', title: 'Company reports revenue growth', source: 'Publisher A', sourceUrl: 'https://example.com/article', publishedAt: Date.UTC(2026, 9, 27, 10), origin: 'wire', matches: ['COMPANY'], ...patch })

describe('Monitor reading state', () => {
  it('preserves article state across serialization and changing transport IDs', () => {
    const item = article()
    let state = rememberArticles(emptyMonitorReadingState(), [item], 10)
    state = updateArticleReading(state, item, { openedAt: 11, savedAt: 12, dismissedAt: 13 })
    const restored = parseMonitorReadingState(JSON.parse(JSON.stringify(state)))
    expect(restored.articles[0]).toEqual({ key: newsReadingKey(item), seenAt: 10, openedAt: 11, savedAt: 12, dismissedAt: 13, item })
    expect(newsReadingKey(article({ id: 'search:changed' }))).toBe(restored.articles[0].key)
    expect(rememberArticles(restored, [item], 20)).toBe(restored)
  })

  it('rejects unsafe saved links, invalid timestamps, duplicate records and unbounded preferences', () => {
    const state = updateArticleReading(emptyMonitorReadingState(), article(), { savedAt: 1 })
    expect(() => parseMonitorReadingState({ ...state, articles: [...state.articles, ...state.articles] })).toThrow()
    expect(() => parseMonitorReadingState({ ...state, articles: [{ ...state.articles[0], item: article({ sourceUrl: 'javascript:alert(1)' }) }] })).toThrow()
    expect(() => parseMonitorReadingState({ ...state, articles: [{ ...state.articles[0], openedAt: Number.NaN }] })).toThrow()
    expect(() => parseMonitorReadingState({ articles: [], follows: Array.from({ length: 31 }, (_, index) => ({ id: String(index), query: String(index), region: 'IN' })) })).toThrow()
    expect(() => parseMonitorReadingState({ articles: [], follows: [{ id: '1', query: 'Banks', region: 'IN' }, { id: '2', query: 'banks', region: 'IN' }] })).toThrow()
    expect(parseMonitorReadingState(undefined)).toEqual(emptyMonitorReadingState())
  })

  it('removes tracking data while retaining meaningful URL parameters', () => {
    expect(canonicalNewsUrl('https://example.com/story?id=1&utm_source=wire&gclid=tracking#top')).toBe('https://example.com/story?id=1')
    expect(() => canonicalNewsUrl('https://user:password@example.com/story')).toThrow()
  })
})
