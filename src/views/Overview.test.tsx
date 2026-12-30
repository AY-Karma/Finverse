// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { investmentWorkspace } from '../investmentWorkspace'
import { quoteKey } from '../valuation'
import { applySipEstimates } from '../sipHoldings'
import { loadSettings } from '../store'
import type { Position } from '../types'
import type { SipPlan } from '../sipPlans'
import type { useStore } from '../useStore'
import { Overview } from './Overview'

const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore>, format: vi.fn() }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('../valuation', async (original) => {
  const actual = await original<typeof import('../valuation')>()
  return { ...actual, formatCurrency: (...args: Parameters<typeof actual.formatCurrency>) => { state.format(); return actual.formatCurrency(...args) } }
})
vi.mock('./PortfolioPerformance', () => ({ PortfolioPerformance: ({ scope }: { scope: string }) => <section className="portfolio-performance" data-scope={scope}>Portfolio performance</section> }))
vi.mock('./MarketIndexTicker', () => ({ MarketIndexTicker: ({ allowed }: { allowed: boolean }) => <div className="ticker-wrap" data-indices-allowed={allowed}>{['Bank Nifty', 'NIFTY 50'].map((name) => <span className="ticker-item" key={name}>{name}</span>)}</div> }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('overview valuation and visible work', () => {

  it('shows account import questions beside the affected SIP in expanded fund details', async () => {
    const fund: Position = { id: 'fund', ticker: 'Fund', name: 'Test Fund Growth', type: 'mutual-fund', quantity: 120, buyPrice: 70, invested: 8400, lastPrice: 90, currency: 'INR', mfScheme: { code: 122639, name: 'Test Fund Growth', source: 'confirmed' } }
    const folios = [{ id: 'account-1', name: 'Main account', importedAt: Date.parse('2026-11-10T10:00:00Z'), positions: [fund], statement: { id: 'new-import', fileName: 'cas.pdf', statementDate: '2026-11-10', completeness: 'complete' as const }, previousRevision: { statement: { id: 'prev', fileName: 'cas.pdf', statementDate: '2026-10-31', completeness: 'complete' as const }, importedAt: Date.parse('2026-10-31T10:00:00Z'), positions: [fund] } }]
    const plan: SipPlan = { id: 'sip', schemeCode: 122639, schemeName: fund.name, amount: 5000, day: 5, start: '2026-12-05', provider: 'groww', method: 'Provider AutoPay', paused: false, instalments: [{ date: '2026-11-05', status: 'recorded', amount: 5000, navDate: '2026-11-05', nav: 100, units: 50, added: true }] }
    const answer = vi.fn((_planId: string, _date: string, _review: { accountId: string; importId: string; statementDate: string }, _yes: boolean) => true)
    const positions = applySipEstimates(investmentWorkspace.prepareHoldings(folios), [plan]).positions
    state.store = { positions, rawPositions: [fund], folios, sipPlans: [plan], snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {} }), settings: { ...loadSettings(), hideValues: false }, setSipEstimatesAdded: vi.fn(), answerSipImport: answer, workspaceReadOnly: false, refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Show details for Test Fund Growth"]')?.click())
      expect(container.querySelector('.ledger-sip-question')?.textContent).toContain('Is your 5 Nov SIP in Main account?')
      expect(container.querySelector('.ledger-sip-toggle')?.getAttribute('aria-label')).toContain('Remove 5 Nov SIP estimate')
      await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.ledger-sip-question button')].find((button) => button.textContent === 'Yes')!.click())
      expect(answer).toHaveBeenCalledWith('sip', '2026-11-05', { accountId: 'account-1', importId: 'new-import', statementDate: '2026-11-10' }, true)
    } finally { await act(async () => root.unmount()) }
  })

  it('masks mutual-fund return colours on mobile while retaining visible returns when unmasked', async () => {
    const fund: Position = { id: 'fund', ticker: 'Fund', name: 'Test Fund Growth', type: 'mutual-fund', quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 120, currency: 'INR' }
    const folios = [{ id: 'fund-folio', name: 'Fund', importedAt: Date.now(), positions: [fund] }]
    state.store = { positions: [fund], rawPositions: [fund], snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {} }), settings: { ...loadSettings(), hideValues: false, allowExternalData: false }, refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div'), root = createRoot(container)
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(container.querySelector<HTMLButtonElement>('[aria-label="Refresh prices now"]')?.disabled).toBe(true)
      expect(container.querySelector('.overview-refresh-control')?.getAttribute('title')).toContain('NAVs update by themselves once AMFI publishes them')
      await act(async () => container.querySelectorAll<HTMLButtonElement>('.scope-switch button')[2].click())
      expect(container.querySelector('.ledger-mobile-list .up')).not.toBeNull()
      state.store = { ...state.store, settings: { ...state.store.settings, hideValues: true } }
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(container.querySelector('.ledger-mobile-list .up, .ledger-mobile-list .down')).toBeNull()
    } finally { await act(async () => root.unmount()) }
  })

  it('opens the existing import flow from the empty portfolio welcome', async () => {
    const refreshNow = vi.fn()
    const onRequestImport = vi.fn()
    state.store = {
      positions: [], rawPositions: [],
      snapshot: investmentWorkspace.readSnapshot({ folios: [], quotes: {} }),
      settings: loadSettings(), refreshNow, marketDataRefreshing: false,
    } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={onRequestImport} />))
      const importButton = container.querySelector<HTMLButtonElement>('button')!
      await act(async () => importButton.click())
      expect(onRequestImport).toHaveBeenCalledOnce()
      expect(refreshNow).not.toHaveBeenCalled()
      expect(container.querySelector('.scoreboard')).toBeNull()
    } finally { await act(async () => root.unmount()) }
  })

  it('shows holding price moves in the ledger while the quick view stays on public indices', async () => {
    const positions: Position[] = ['DOWN', 'UP', 'FLAT', 'MISSING', 'INVALID', 'REVIEW'].map((ticker) => ({
      id: ticker, ticker, name: ticker, type: 'stock', quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 120,
      ...(ticker === 'REVIEW' ? { identityIssue: 'Confirm venue' } : {}),
    }))
    const folios = [{ id: 'test', name: 'Test', importedAt: Date.now(), positions }]
    const quote = { price: 120, at: Date.now(), source: 'yahoo' as const }
    const quotes = {
      [quoteKey(positions[0])]: { ...quote, change: -5 },
      [quoteKey(positions[1])]: { ...quote, change: 2, changePct: 1.69 },
      [quoteKey(positions[2])]: { ...quote, change: 0, changePct: 0 },
      [quoteKey(positions[4])]: { ...quote, price: NaN, change: 5, changePct: 5 },
      [quoteKey(positions[5])]: { ...quote, change: 5, changePct: 5 },
    }
    state.store = { positions, rawPositions: positions, snapshot: investmentWorkspace.readSnapshot({ folios, quotes }), settings: { ...loadSettings(), hideValues: false, allowExternalData: true }, setSettings: vi.fn(), refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div')
    const root = createRoot(container)
    const render = () => act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
    try {
      await render()
      const cells = [...container.querySelectorAll('.ticker-item')]
      expect(cells.map((cell) => cell.textContent)).toEqual(['Bank Nifty', 'NIFTY 50'])
      expect(container.querySelector('.ticker-wrap')?.textContent).not.toMatch(/DOWN|MISSING|REVIEW/)
      const rows = [...container.querySelectorAll('.table--ledger > tbody > tr')]
      expect(rows[0].querySelector('.ltp-arrow')?.textContent).toBe('▼')
      expect(rows[0].querySelector('.last-trade-move')?.textContent).toBe('−₹5.00')
      expect(rows[1].querySelector('.last-trade-move')?.textContent).toBe('+₹2.00')
      expect(rows[2].querySelector('.ltp-arrow')).toBeNull()
      expect(rows[3].querySelector('.last-trade-move')?.textContent).toBe('—')
      const mobileLtp = container.querySelector('.ledger-mobile-last-trade')!
      expect(mobileLtp.querySelector('.ltp-arrow')?.textContent).toBe('▼')
      expect(mobileLtp.querySelector('.last-trade-move')?.textContent).toBe('−₹5.00')
      expect(container.querySelector('.ledger-mobile-row')?.tagName).toBe('DIV')
      expect(container.querySelector('.ledger-mobile-row[aria-expanded], .ledger-mobile-detail, .ledger-expand-icon')).toBeNull()
      expect(container.querySelector('.table--ledger .ledger-caret')).toBeNull()

      state.store = { ...state.store, settings: { ...state.store.settings, hideValues: true } }
      await render()
      expect(container.querySelector('.ticker-item')?.textContent).toBe('Bank Nifty')
      expect(container.querySelector('.last-trade')?.textContent).toBe('••••••••••••')
      expect(container.querySelector('.ltp-arrow')).toBeNull()

      expect(container.querySelector('.ledger-mobile-list .up, .ledger-mobile-list .down')).toBeNull()
      expect(container.querySelector('.ledger-mobile-last-trade')?.textContent).not.toContain('₹')

      state.store = { ...state.store, settings: { ...state.store.settings, hideValues: false, allowExternalData: false } }
      await render()
      expect(container.querySelector('[data-indices-allowed]')?.getAttribute('data-indices-allowed')).toBe('false')
      expect(container.querySelector('.last-trade-move')?.textContent).toBe('—')
    } finally { await act(async () => root.unmount()) }
  })

  it('shows pending imported listings, links to their review, and clears the notice after approval', async () => {
    const onGoTo = vi.fn()
    const positions: Position[] = [
      { id: 'inferred', ticker: 'TCS', name: 'TCS', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120, exchangeSource: 'inferred' },
      { id: 'unresolved', ticker: 'SBIN', name: 'State Bank', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120, exchangeSource: 'explicit', identityIssue: 'Confirm the venue' },
      { id: 'reviewed', ticker: 'RELIANCE', name: 'Reliance', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120, exchangeSource: 'explicit' },
      { id: 'fund', ticker: 'Fund', name: 'Fund', type: 'mutual-fund', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120 },
    ]
    const folios = [{ id: 'test', name: 'Test', importedAt: Date.now(), positions }]
    state.store = { positions: [], rawPositions: [], snapshot: investmentWorkspace.readSnapshot({ folios: [], quotes: {} }), settings: { ...loadSettings(), allowExternalData: true }, setSettings: vi.fn(), refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div')
    const root = createRoot(container)
    const render = () => act(async () => root.render(<Overview onGoTo={onGoTo} onRequestImport={vi.fn()} />))
    try {
      await render()
      expect(container.querySelector('.overview-review')).toBeNull()
      state.store = { ...state.store, positions, rawPositions: positions, snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {} }) }
      await render()
      const notice = container.querySelector('.page-head .overview-review')!
      const reviewButton = notice.querySelector('button')!
      expect(reviewButton.querySelector('.overview-review-note')?.textContent).toBe('Review listings')
      expect(reviewButton.querySelector('.overview-review-meta')?.textContent).toBe('2 pending')
      expect(container.querySelector('.overview-title-row > h1.sr-only')?.textContent).toBe('Overview')
      expect(container.querySelector('#instrument-review')).toBeNull()
      await act(async () => notice.querySelector('button')!.click())
      expect(onGoTo).toHaveBeenCalledWith('settings', 'instrument-review')
      state.store = { ...state.store, settings: { ...state.store.settings, allowExternalData: false } }
      await render()
      expect(notice.querySelector('.overview-review-meta')?.textContent).toBe('2 pending')
      state.store = { ...state.store, positions: positions.map((position) => ({ ...position, exchangeSource: 'explicit', identityIssue: undefined })) }
      await render()
      expect(container.querySelector('.overview-review')).toBeNull()
    } finally { await act(async () => root.unmount()) }
  })

  it('puts one button beside the ledger title on phones when the holdings need action', async () => {
    const onGoTo = vi.fn(), day = 86_400_000
    const positions: Position[] = [{ id: 'a', ticker: 'TCS', name: 'TCS', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120, exchangeSource: 'explicit' }]
    const folio = (id: string, age: number) => ({ id, name: id, importedAt: Date.now() - age * day, positions })
    const show = (...folios: ReturnType<typeof folio>[]) => { state.store = { positions, rawPositions: positions, snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {} }), settings: { ...loadSettings(), allowExternalData: false }, setSettings: vi.fn(), refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore> }
    window.matchMedia = ((query: string) => ({ matches: query === '(max-width: 768px)' })) as typeof window.matchMedia
    const container = document.createElement('div')
    const root = createRoot(container)
    const render = () => act(async () => root.render(<Overview onGoTo={onGoTo} onRequestImport={vi.fn()} />))
    const notice = () => container.querySelector<HTMLButtonElement>('.ledger-head .ledger-action')
    try {
      show(folio('old', 30.5)); await render()
      expect(notice()!.textContent).toBe('Needs Action')
      expect(notice()!.getAttribute('aria-label')).toBe('Needs Action: 30 days old')
      expect(container.querySelector('.overview-notices')).toBeNull()
      await act(async () => notice()!.click())
      expect(onGoTo).toHaveBeenCalledWith('settings', 'manage-holdings')
      show(folio('old', 30), folio('new', 1)); await render()
      expect(notice()!.title).toBe('1 of 2 folios outdated')
      show(folio('new', 1)); await render()
      expect(notice()).toBeNull()
    } finally {
      await act(async () => root.unmount())
      delete (window as Partial<Window>).matchMedia
    }
  })

  it('keeps the sort menu open until the pressed option sorts, where buttons do not take focus', async () => {
    const positions: Position[] = ['AAA', 'BBB'].map((ticker) => ({ id: ticker, ticker, name: ticker, type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 110, currency: 'INR' }))
    const folios = [{ id: 'sort', name: 'Sort', importedAt: Date.now(), positions }]
    state.store = { positions, rawPositions: positions, snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {} }), settings: { ...loadSettings(), hideValues: false, allowExternalData: false }, refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('main'), root = createRoot(container)
    container.tabIndex = -1
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(container.querySelector('.panel--ledger .panel-title')?.textContent).toBe('Ledger')
      const menu = container.querySelector<HTMLDetailsElement>('.ledger-sort-menu')!
      const option = [...menu.querySelectorAll('button')].find((button) => button.textContent === 'Symbol Z–A')!
      menu.open = true
      // Safari moves focus to the nearest focusable parent of the pressed button, before the click.
      await act(async () => menu.querySelector('summary')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: option.parentElement!.closest('[tabindex]') })))
      expect(menu.open).toBe(true)
      await act(async () => option.click())
      expect(menu.open).toBe(false)
      expect([...container.querySelectorAll('.table--ledger .ledger-symbol-name')].map((node) => node.textContent)).toEqual(['BBB', 'AAA'])
    } finally { await act(async () => root.unmount()) }
  })

  it('keeps imported fund XIRRs in the ledger without averaging a portfolio XIRR', async () => {
    const positions: Position[] = [12, 24].map((xirr, index) => ({ id: String(index), ticker: `Fund ${index}`, name: `Fund ${index}`, type: 'mutual-fund', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120, xirr }))
    const folios = [{ id: 'funds', name: 'Funds', importedAt: Date.now(), positions }]
    state.store = { positions, rawPositions: positions, folios, snapshot: investmentWorkspace.readSnapshot({ folios, quotes: {} }), liveQuotes: {}, settings: { ...loadSettings(), allowExternalData: false }, setSettings: vi.fn(), refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      const allFund = container.querySelector<HTMLButtonElement>('.table--ledger [aria-label="Show details for Fund 0"]')!
      // The arrow follows the name, so fund names line up with every other holding's.
      expect(allFund.previousElementSibling?.textContent).toBe('Fund 0')
      expect(container.querySelector('.ledger-mobile-list .ledger-expand-icon')?.previousElementSibling?.textContent).toBe('Fund 0')
      expect(allFund).not.toBeNull()
      // The saved launch screen is taken only while Overview looks the way it opens.
      const changed = () => container.querySelector('.overview-body')!.hasAttribute('data-changed')
      expect(changed()).toBe(false)
      await act(async () => container.querySelector<HTMLButtonElement>('.table--ledger thead button')!.click())
      expect(changed()).toBe(true)
      for (let i = 0; i < 2; i++) if (changed()) await act(async () => container.querySelector<HTMLButtonElement>('.table--ledger thead button')!.click())
      expect(changed()).toBe(false)
      await act(async () => allFund.click())
      expect(changed()).toBe(true)
      expect(allFund.getAttribute('aria-expanded')).toBe('true')
      expect(container.querySelector('.table--ledger .ledger-fund-detail')?.textContent).toContain('Imported XIRR')
      await act(async () => allFund.click())
      expect(changed()).toBe(false)
      const allMobileFund = container.querySelector<HTMLButtonElement>('.ledger-mobile-row--fund')!
      await act(async () => allMobileFund.click())
      expect(allMobileFund.getAttribute('aria-expanded')).toBe('true')
      await act(async () => allMobileFund.click())
      await act(async () => container.querySelectorAll<HTMLButtonElement>('.scope-btn')[2].click())
      expect(changed()).toBe(true)
      const mobileFund = container.querySelector<HTMLButtonElement>('.ledger-mobile-row')!
      await act(async () => mobileFund.click())
      expect(mobileFund.getAttribute('aria-expanded')).toBe('true')
      expect(container.querySelector('.ledger-mobile-detail')?.textContent).toContain('Imported XIRR')
      await act(async () => mobileFund.click())
      expect(container.querySelector('.ledger-mobile-detail')).toBeNull()
      const summary = container.querySelector('.mf-summary')
      expect(summary?.textContent).not.toContain('18.00%')
      expect(container.textContent).toContain('+12.00%')
      expect(container.textContent).toContain('+24.00%')
      const mergedPositions = positions.map((position) => ({ ...position, ticker: 'Combined Fund', name: 'Combined Fund' }))
      const mergedFolios = [{ ...folios[0], positions: mergedPositions }]
      const snapshot = investmentWorkspace.readSnapshot({ folios: mergedFolios, quotes: {} })
      state.store = { ...state.store, positions: snapshot.positions, rawPositions: mergedPositions, folios: mergedFolios, snapshot }
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(container.querySelector('.panel--ledger .table tbody tr td:nth-child(6)')?.textContent).toBe('—')
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Show details for Combined Fund"]')?.click())
      expect([...container.querySelectorAll('.trow--nested .ledger-members [data-label="XIRR"]')].map((node) => node.textContent)).toEqual(['+12.00%', '+24.00%'])
      expect(container.textContent).toContain('A merged XIRR requires dated cash flows')
    } finally { await act(async () => root.unmount()) }
  })

  it('excludes unpriced holdings from P&L and keeps index work independent of holding count', async () => {
    const positions: Position[] = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), ticker: `HOLD${i}`, name: `Holding ${i}`, type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: i === 4999 ? null : 120 }))
    const folios = [{ id: 'test', name: 'Test', importedAt: Date.now(), positions }]
    const snapshot = investmentWorkspace.readSnapshot({ folios, quotes: {} })
    state.store = { positions, rawPositions: positions, folios, snapshot, liveQuotes: {}, settings: { ...loadSettings(), allowExternalData: false }, setSettings: vi.fn(), refreshNow: vi.fn(), marketDataRefreshing: false, marketDataResult: null } as unknown as ReturnType<typeof useStore>
    state.format.mockClear()
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(container.querySelector('.score--session .score-value')?.textContent).toBe('—')
      expect(container.querySelector('.score--session')?.textContent).toContain('Awaiting updates')
      expect(snapshot.unpricedCount).toBe(1)
      expect(snapshot.pnl).toBe(99_980)
      expect(container.querySelectorAll('.ticker-item')).toHaveLength(2)
      expect(state.format.mock.calls.length).toBeLessThan(1500)
      expect(container.querySelectorAll('.panel--ledger tbody > tr')).toHaveLength(10)
      const pager = container.querySelector('[aria-label="Ledger pages"]')!
      expect(pager.textContent).toContain('1–10 / 5000')
      await act(async () => [...pager.querySelectorAll('button')].find((button) => button.textContent === 'Next')!.click())
      expect(pager.textContent).toContain('11–20 / 5000')
      expect(container.querySelector('.panel--ledger tbody')?.textContent).toContain('HOLD19')
    } finally { await act(async () => root.unmount()) }
  })

  it('keeps only the session summary beside public indices and masks private movement data', async () => {
    const positions: Position[] = [
      { id: 'winner', ticker: 'WIN', name: 'Winner', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 120 },
      { id: 'loser', ticker: 'LOSS', name: 'Loser', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 90 },
    ]
    const folios = [{ id: 'test', name: 'Test', importedAt: Date.now(), positions }]
    const quotes = {
      [quoteKey(positions[0])]: { price: 120, change: -8, at: Date.parse('2026-10-01T10:00:00Z'), source: 'yahoo' as const },
      [quoteKey(positions[1])]: { price: 90, change: 1, at: Date.parse('2026-10-01T10:00:00Z'), source: 'yahoo' as const },
    }
    const snapshot = investmentWorkspace.readSnapshot({ folios, quotes })
    state.store = { positions, rawPositions: positions, folios, snapshot, liveQuotes: quotes, settings: { ...loadSettings(), currency: 'INR', hideValues: false, allowExternalData: true }, setSettings: vi.fn(), refreshNow: vi.fn(), marketDataRefreshing: false, marketDataResult: null } as unknown as ReturnType<typeof useStore>
    const container = document.createElement('div')
    const root = createRoot(container)
    const onGoTo = vi.fn()
    try {
      await act(async () => root.render(<Overview onGoTo={onGoTo} onRequestImport={vi.fn()} />))
      const summary = container.querySelector('.overview-market-strip .scoreboard')!
      const session = summary.querySelector('[aria-label="Session summary"]')!
      expect([...summary.querySelectorAll('.score > .score-value')].map((node) => node.textContent)).toEqual(['−₹7.00'])
      expect(container.querySelector('.overview-market-strip .ticker-wrap')?.getAttribute('data-indices-allowed')).toBe('true')
      expect(session.querySelector('.score-value')?.getAttribute('aria-label')).toBe('Latest session · 01 Oct 2026 portfolio move: −₹7.00')
      expect(session.querySelector('.score-value')?.classList.contains('down')).toBe(true)
      expect(session.querySelector('time')?.dateTime).toBe('2026-10-01')
      expect(session.querySelector('time')?.textContent).toBe('Thursday 01 Oct 2026')
      expect(session.querySelector('.score-label button')?.getAttribute('aria-label')).toBeNull()
      expect(session.lastElementChild?.classList.contains('score-session-basis')).toBe(true)
      const toggle = session.querySelector<HTMLButtonElement>('button')!
      const detail = () => container.querySelector('#session-move-detail')
      expect(detail()).toBeNull()
      await act(async () => toggle.click())
      await act(async () => { await import('./SessionContributors') })
      expect(detail()?.querySelectorAll('.session-contributors-row')).toHaveLength(2)
      expect(detail()?.textContent).toContain('−₹8.00')
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      expect(onGoTo).not.toHaveBeenCalled()
      await act(async () => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
      expect(detail()).toBeNull()
      // Holdings grow with every import, so nothing may share their row; only the two fixed-height panels are paired.
      const sections = [...container.querySelectorAll('.overview-body > *')]
      expect(sections.map((node) => node.className)).toEqual(['panel panel--ledger', 'overview-pair'])
      expect([...sections[1].children].map((node) => node.className)).toEqual(['panel panel--portfolio', 'panel panel--mood'])
      const portfolioPanel = container.querySelector('.panel--portfolio')!
      expect(portfolioPanel.querySelector('.portfolio-performance')).not.toBeNull()

      const gainQuotes = { ...quotes, [quoteKey(positions[0])]: { ...quotes[quoteKey(positions[0])], change: 7 } }
      state.store = { ...state.store, snapshot: investmentWorkspace.readSnapshot({ folios, quotes: gainQuotes }) }
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(session.querySelector('.score-value')?.textContent).toBe('+₹8.00')
      expect(session.querySelector('.score-value')?.classList.contains('up')).toBe(true)

      const flatQuotes = Object.fromEntries(Object.entries(quotes).map(([key, quote]) => [key, { ...quote, change: 0 }]))
      state.store = { ...state.store, snapshot: investmentWorkspace.readSnapshot({ folios, quotes: flatQuotes }) }
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect(session.querySelector('.score-value')?.textContent).toBe('₹0.00')
      expect(session.querySelector('.score-value')?.classList.contains('up')).toBe(false)
      expect(session.querySelector('.score-value')?.classList.contains('down')).toBe(false)

      state.store = { ...state.store, settings: { ...state.store.settings, hideValues: true } }
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      expect([...summary.querySelectorAll('.score-value')].every((node) => node.textContent === '••••••')).toBe(true)
      await act(async () => toggle.click())
      expect(detail()?.textContent).toContain('Values are hidden')
      expect(toggle.getAttribute('title')).toBeNull()
      await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(detail()).toBeNull()
      expect(session.querySelector('.score-value')?.getAttribute('aria-label')).toBe('Session movement hidden')
      expect(session.querySelector('.score-session-basis')?.getAttribute('title')).toBeNull()
      expect(summary.textContent).not.toMatch(/₹|WIN|LOSS|20\.00|10\.00/)
      const labels = [...container.querySelectorAll('[title], [aria-label]')].map(element => `${element.getAttribute('title') || ''} ${element.getAttribute('aria-label') || ''}`).join(' ')
      expect(labels).not.toMatch(/WIN|LOSS/)
      expect(session.textContent).not.toMatch(/gained|lost|₹/)
    } finally { await act(async () => root.unmount()) }
  })

  it('keeps mixed session moves stock/ETF-only and restores the scoped published NAV move', async () => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const positions: Position[] = [
      { id: 'stock', ticker: 'STOCK', name: 'Stock', type: 'stock', quantity: 2, buyPrice: 100, invested: 200, lastPrice: 110 },
      { id: 'etf', ticker: 'ETF', name: 'ETF', type: 'etf', quantity: 3, buyPrice: 45, invested: 135, lastPrice: 50 },
      { id: 'fund', ticker: 'FUND', name: 'Fund', type: 'mutual-fund', quantity: 5, buyPrice: 100, invested: 500, lastPrice: 120, mfScheme: { code: 123, name: 'Fund', source: 'confirmed' } },
    ]
    const folios = [{ id: 'scope', name: 'Scope', importedAt: Date.now(), positions }]
    const quotes = {
      [quoteKey(positions[0])]: { price: 110, change: 5, at: Date.now(), source: 'yahoo' as const },
      [quoteKey(positions[1])]: { price: 50, change: 2, at: Date.now(), source: 'yahoo' as const },
      [quoteKey(positions[2])]: { price: 120, change: 2, at: Date.now(), source: 'nav' as const },
    }
    state.store = { positions, rawPositions: positions, snapshot: investmentWorkspace.readSnapshot({ folios, quotes }), settings: { ...loadSettings(), hideValues: false, allowExternalData: true }, refreshNow: vi.fn(), marketDataRefreshing: false } as unknown as ReturnType<typeof useStore>
    expect(state.store.snapshot.dailyChange).toBe(26)
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<Overview onGoTo={vi.fn()} onRequestImport={vi.fn()} />))
      const movement = () => container.querySelector('.score--session .score-value')?.textContent
      expect(movement()).toBe('+₹16.00')
      expect(container.querySelector('.score--session')?.textContent).toContain('2 of 2 stocks + ETFs')
      expect(container.querySelector('.score--session .score-value')?.getAttribute('aria-label')).toContain('stocks + ETFs move')
      const symbolHeader = container.querySelector<HTMLTableCellElement>('.table--ledger th')!
      const sortButton = symbolHeader.querySelector('button')!
      const scopeButton = container.querySelector('.ledger-controls .scope-btn')
      expect(symbolHeader.getAttribute('aria-sort')).toBe('none')
      await act(async () => sortButton.click())
      expect(container.querySelector('.table--ledger th')?.getAttribute('aria-sort')).toBe('ascending')
      expect(container.querySelector('.table--ledger th button')).toBe(sortButton)
      expect(container.querySelector('.ledger-controls .scope-btn')).toBe(scopeButton)
      await act(async () => container.querySelector<HTMLButtonElement>('.table--ledger th button')!.click())
      expect(container.querySelector('.table--ledger th')?.getAttribute('aria-sort')).toBe('descending')
      const choose = async (label: string) => act(async () => [...container.querySelectorAll<HTMLButtonElement>('.ledger-controls .scope-btn')].find((button) => button.textContent?.startsWith(label))!.click())
      await choose('Mutual Funds')
      expect(movement()).toBe('+₹10.00')
      expect(container.querySelector('.score--session')?.textContent).toContain('NAV move')
      expect(container.querySelector('.score--session')?.textContent).toContain('1 of 1 published NAVs')
      expect(container.querySelector('.score--session .score-value')?.getAttribute('aria-label')).toContain('published NAV move')
      expect(container.querySelectorAll('.scoreboard > .score')).toHaveLength(1)
      expect(container.querySelector('.portfolio-performance')?.getAttribute('data-scope')).toBe('mutual')
      expect(container.querySelector('.panel--ledger')?.textContent).not.toContain('XIRR')
      await choose('Equity')
      expect(movement()).toBe('+₹16.00')
      await choose('All')
      expect(movement()).toBe('+₹16.00')
    } finally { await act(async () => root.unmount()); canvas.mockRestore() }
  })

})
