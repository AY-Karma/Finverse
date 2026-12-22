import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appendPortfolioSnapshot, loadPortfolioSnapshots, updatePortfolioSnapshots } from './portfolioHistory'

const values = new Map<string, string>()

beforeEach(() => {
  values.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
})

describe('portfolio snapshots', () => {
  it('records an account event without a balance change and retains it during subsequent price observations', () => {
    const balance = { at: Date.UTC(2026, 0, 1, 4), value: 100, invested: 90, pnl: 10, holdingCount: 1 }
    const event = { kind: 'account-update' as const, accountId: 'account', statementId: 'statement' }
    const changed = updatePortfolioSnapshots({ ...balance, at: balance.at + 1_000, event }, [balance])
    expect(changed[0].event).toEqual(event)
    const later = updatePortfolioSnapshots({ ...balance, at: balance.at + 2_000, value: 110, pnl: 20 }, changed)
    expect(later[0]).toMatchObject({ event, value: 110 })
  })
  it('keeps only the latest snapshot for an Indian market day', () => {
    const first = { at: Date.UTC(2026, 0, 1, 4), value: 100, invested: 90, pnl: 10, holdingCount: 1 }
    const later = { ...first, at: first.at + 60_000, value: 101, pnl: 11 }
    appendPortfolioSnapshot(first)
    appendPortfolioSnapshot(later)
    expect(loadPortfolioSnapshots()).toEqual([later])
  })

  it('keeps days another tab recorded after this tab loaded its history', () => {
    const day = (date: number) => ({ at: Date.UTC(2026, 0, date, 4), value: 100, invested: 90, pnl: 10, holdingCount: 1 })
    values.set('finverse:portfolio-snapshots', JSON.stringify([day(1), day(2)]))
    expect(appendPortfolioSnapshot(day(5), [day(1)])).toEqual([day(1), day(2), day(5)])
    expect(loadPortfolioSnapshots()).toEqual([day(1), day(2), day(5)])
  })

  it('returns the same list when nothing changed, so the page is not redrawn', () => {
    const balance = { at: Date.UTC(2026, 0, 1, 4), value: 100, invested: 90, pnl: 10, holdingCount: 1 }
    const saved = appendPortfolioSnapshot(balance)
    expect(loadPortfolioSnapshots()).toBe(saved)
    expect(appendPortfolioSnapshot({ ...balance, at: balance.at + 5_000 }, saved)).toBe(saved)
  })

  it('starts a new day at midnight in India and keeps two years of days', () => {
    const at = Date.UTC(2026, 0, 1, 18, 29)
    const balance = { at, value: 100, invested: 90, pnl: 10, holdingCount: 1 }
    const beforeMidnight = appendPortfolioSnapshot(balance)
    expect(appendPortfolioSnapshot({ ...balance, at: at + 60_000, value: 101 }, beforeMidnight)).toHaveLength(2)
    const days = Array.from({ length: 730 }, (_, day) => ({ ...balance, at: Date.UTC(2024, 0, 1 + day, 4) }))
    const next = updatePortfolioSnapshots({ ...balance, at: Date.UTC(2024, 0, 731, 4), value: 120 }, days)
    expect(next).toHaveLength(730)
    expect(next[0]).toEqual(days[1])
    expect(next[729].value).toBe(120)
  })

  it('merges an older snapshot into its own day', () => {
    const day = (date: number, value = 100) => ({ at: Date.UTC(2026, 0, date, 4), value, invested: 90, pnl: 10, holdingCount: 1 })
    expect(updatePortfolioSnapshots(day(2, 105), [day(1), day(3)])).toEqual([day(1), day(2, 105), day(3)])
  })

  it('ignores malformed stored data', () => {
    values.set('finverse:portfolio-snapshots', '{bad json')
    expect(loadPortfolioSnapshots()).toEqual([])
  })
})
