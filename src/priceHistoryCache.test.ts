import './test/storage'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dropExpiredPriceHistory, dropOldestPriceHistory, setItemOverPriceHistory } from './priceHistoryCache'
import { saveFolios } from './store'

const key = (symbol: string) => `finverse:history:v2:${symbol}`
const entry = (at: number, close = 100) => JSON.stringify({ from: '2026-01-01', to: '2026-12-01', points: [{ date: '2026-01-01', close }], at })

function limitStorage(limit: number) {
  const setItem = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name, value) {
    let used = name.length + value.length
    for (let index = 0; index < this.length; index += 1) {
      const other = this.key(index)!
      if (other !== name) used += other.length + this.getItem(other)!.length
    }
    if (used > limit) throw new DOMException('Full', 'QuotaExceededError')
    setItem.call(this, name, value)
  })
}

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

describe('saved price history', () => {
  it('drops only expired and unreadable prices', () => {
    localStorage.setItem(key('OLD'), entry(1_000))
    localStorage.setItem(key('NEW'), entry(9_500))
    localStorage.setItem(key('BROKEN'), '{')
    localStorage.setItem('finverse:folios', 'holdings')
    dropExpiredPriceHistory(1_000, 10_000)
    expect(localStorage.getItem(key('OLD'))).toBeNull()
    expect(localStorage.getItem(key('BROKEN'))).toBeNull()
    expect(localStorage.getItem(key('NEW'))).not.toBeNull()
    expect(localStorage.getItem('finverse:folios')).toBe('holdings')
  })

  it('frees the older half first and reports when nothing is left', () => {
    for (const [symbol, at] of [['C', 3], ['A', 1], ['B', 2], ['D', 4]] as const) localStorage.setItem(key(symbol), entry(at))
    expect(dropOldestPriceHistory()).toBe(true)
    expect(['A', 'B', 'C', 'D'].filter((symbol) => localStorage.getItem(key(symbol)))).toEqual(['C', 'D'])
    localStorage.clear()
    expect(dropOldestPriceHistory()).toBe(false)
  })

  it('makes room for holdings when prices fill the browser storage', () => {
    localStorage.setItem(key('TCS.NS'), 'x'.repeat(900))
    limitStorage(1_000)
    const folio = { id: 'one', name: 'Broker', importedAt: 1, positions: [{ id: 'p', ticker: 'TCS', name: 'TCS', type: 'stock' as const, quantity: 1, buyPrice: 1, invested: 1 }] }
    expect(saveFolios([folio as never])).toBe(true)
    expect(localStorage.getItem('finverse:folios')).toContain('TCS')
  })

  it('still reports a full browser when there are no prices to drop', () => {
    limitStorage(10)
    expect(() => setItemOverPriceHistory('finverse:folios', 'x'.repeat(50))).toThrow()
  })
})
