import { Fragment, lazy, memo, startTransition, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { PullToRefresh } from './PullToRefresh'
import { combinedPositionMembers, computePortfolioStats, dailyPriceMove, effectivePrice as livePriceOf, formatCurrency, formatPercent, gainTone, hasSupportedValuationCurrency, positionPnl, positionPnlPct, positionValue, signedCurrency } from '../valuation'
import { useStore } from '../useStore'
import { dateFormatter, istLongDate, numberFormatter } from '../formatters'
import { useMediaQuery, useResponsiveLayout } from '../useMediaQuery'
import { privateValue } from '../privacy'
import { portfolioDataLabels } from '../portfolioDataLabels'
import { investmentWorkspace, type InvestmentSnapshot } from '../investmentWorkspace'
import { hasVerifiedNsePricing, needsInstrumentReview, shortHoldingNames } from '../instruments'
import { folioAgeDays, getFolioFreshness } from '../importFreshness'
import type { LiveQuote, Position } from '../types'
import { sipEntriesForFund, type SipEntry } from '../sipHoldings'
import type { View } from '../useStore'
import { MarketStatus } from './MarketStatus'
import { quoteRefreshIssueText, resolveYahooSymbol } from '../live'
import { MarketMoodSection } from './MarketMood'
import { PortfolioWelcome } from './PortfolioWelcome'
import { MarketIndexTicker } from './MarketIndexTicker'
import { OverviewNotifications } from './OverviewNotifications'
import { HiddenValuesState } from './HiddenValuesState'
import { lazyPanel } from '../lazyPanel'
import './overviewQuality.css'
const PortfolioPerformance = lazy(() => import('./PortfolioPerformance').then((module) => ({ default: module.PortfolioPerformance })))
const SessionContributors = lazyPanel(() => import('./SessionContributors').then((module) => module.SessionContributors), <p className="hint" role="status">Loading session move…</p>)

const LEDGER_PAGE_SIZE = 10
/** Fills the tallest phone below Overview's header. */
const FIRST_FRAME_ROWS = 7
const EMPTY_QUOTES: Record<string, LiveQuote> = {}
// Matches the breakpoint in overviewQuality.css that swaps the ledger table for the mobile list.
const NARROW_LEDGER = '(max-width: 768px)'
/** Wide enough for the performance chart and market mood to share one row above the holdings. */
const CHARTS_FIRST = '(min-width: 1200px)'
function formatCost(value: number, supported: boolean): string {
  return supported ? formatCurrency(value) : 'Unavailable'
}

type Scope = 'all' | 'equity' | 'mutual'
type SortField = 'symbol' | 'qty' | 'buy' | 'ltp' | 'value' | 'pnl'
type SortDir = 'asc' | 'desc'

type LedgerSortGroup = { label: string; options: { value: string; label: string }[] }
const EQUITY_SORT_GROUPS: LedgerSortGroup[] = [
  { label: 'Order', options: [{ value: 'default', label: 'Import order' }] },
  { label: 'Holding', options: [{ value: 'symbol-asc', label: 'Symbol A–Z' }, { value: 'symbol-desc', label: 'Symbol Z–A' }, { value: 'qty-desc', label: 'Quantity: high to low' }, { value: 'qty-asc', label: 'Quantity: low to high' }] },
  { label: 'Price', options: [{ value: 'buy-desc', label: 'Buy price: high to low' }, { value: 'buy-asc', label: 'Buy price: low to high' }, { value: 'ltp-desc', label: 'LTP: high to low' }, { value: 'ltp-asc', label: 'LTP: low to high' }] },
  { label: 'Portfolio', options: [{ value: 'value-desc', label: 'Value: high to low' }, { value: 'value-asc', label: 'Value: low to high' }, { value: 'pnl-desc', label: 'P&L: high to low' }, { value: 'pnl-asc', label: 'P&L: low to high' }] },
]
const FUND_SORT_GROUPS: LedgerSortGroup[] = [
  { label: 'Order', options: [{ value: 'default', label: 'Import order' }] },
  { label: 'Fund', options: [{ value: 'scheme-asc', label: 'Scheme A–Z' }, { value: 'scheme-desc', label: 'Scheme Z–A' }, { value: 'units-desc', label: 'Units: high to low' }, { value: 'units-asc', label: 'Units: low to high' }] },
  { label: 'Portfolio', options: [{ value: 'invested-desc', label: 'Invested: high to low' }, { value: 'invested-asc', label: 'Invested: low to high' }, { value: 'value-desc', label: 'Value: high to low' }, { value: 'value-asc', label: 'Value: low to high' }, { value: 'returns-desc', label: 'Returns: high to low' }, { value: 'returns-asc', label: 'Returns: low to high' }] },
  { label: 'Imported return', options: [{ value: 'xirr-desc', label: 'XIRR: high to low' }, { value: 'xirr-asc', label: 'XIRR: low to high' }] },
]

// Overview redraws every 30 seconds for its market clock; the chart and the mood gauge only when their data changes.
const PerformancePanel = memo(PortfolioPerformance)
const MoodPanel = memo(MarketMoodSection)

/** What moved the portfolio this session, opened from the session cell. */
function SessionMoveDetail({ snapshot, hideValues, setOpen }: { snapshot: InvestmentSnapshot; hideValues: boolean; setOpen: (open: boolean) => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const trigger = document.getElementById('session-move')
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !trigger?.contains(target)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [setOpen])
  return <div ref={panel} className="session-move-detail" id="session-move-detail" role="region" aria-labelledby="session-move">
    {hideValues ? <HiddenValuesState /> : <SessionContributors snapshot={snapshot} formatValue={formatCurrency} compact />}
  </div>
}

function LedgerToolbar({ label, groups, value, onSort, page, total, onPage, pagesLabel }: {
  label: string
  groups: LedgerSortGroup[]
  value: string
  onSort: (value: string) => void
  page: number
  total: number
  onPage: (page: number) => void
  pagesLabel: string
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const options = groups.flatMap((group) => group.options)
  const selected = options.find((option) => option.value === value) ?? options[0]
  const selectedLabel = selected.label.replace(': high to low', ' ↓').replace(': low to high', ' ↑')
  const pageCount = Math.max(1, Math.ceil(total / LEDGER_PAGE_SIZE))
  const close = (restoreFocus = false) => {
    const detail = menu.current
    if (!detail?.open) return
    detail.open = false
    if (restoreFocus) detail.querySelector('summary')?.focus()
  }
  useEffect(() => {
    const detail = menu.current
    const fit = () => {
      if (!detail?.open) return
      const popover = detail.querySelector<HTMLElement>('.benchmark-menu-popover')
      if (!popover) return
      const box = detail.getBoundingClientRect()
      const top = window.visualViewport?.offsetTop ?? 0
      const height = window.visualViewport?.height ?? window.innerHeight
      const tabBar = parseFloat(getComputedStyle(popover).scrollMarginBottom) || 0
      const below = Math.max(0, top + height - tabBar - box.bottom - 24)
      const above = Math.max(0, box.top - top - 24)
      const upwards = below < 240 && above > below
      const width = Math.min(296, window.innerWidth - 48)
      popover.style.left = `${Math.min(Math.max(16, box.right - width), window.innerWidth - width - 16) - box.left}px`
      popover.style.top = upwards ? 'auto' : 'calc(100% + 8px)'
      popover.style.bottom = upwards ? 'calc(100% + 8px)' : 'auto'
      popover.style.maxHeight = `${Math.min(420, upwards ? above : below)}px`
    }
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) close()
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !detail?.open) return
      event.preventDefault()
      close(true)
    }
    detail?.addEventListener('toggle', fit)
    document.addEventListener('click', dismiss)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    window.visualViewport?.addEventListener('resize', fit)
    return () => {
      detail?.removeEventListener('toggle', fit)
      document.removeEventListener('click', dismiss)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit, true)
      window.visualViewport?.removeEventListener('resize', fit)
    }
  }, [])
  const keyboard = (event: KeyboardEvent<HTMLDetailsElement>) => {
    const detail = menu.current
    if (!detail) return
    if (event.key === 'Escape' && detail.open) {
      event.preventDefault()
      close(true)
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = [...detail.querySelectorAll<HTMLButtonElement>('.benchmark-menu-group button')]
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : current < 0 ? Math.max(0, options.findIndex((option) => option.value === value))
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    detail.open = true
    buttons[next]?.focus()
  }
  return <div className="ledger-toolbar">
    {/* Safari does not focus a pressed button but its nearest focusable parent. tabIndex keeps that inside the menu, so onBlur does not close it before the click. */}
    <details ref={menu} tabIndex={-1} className="benchmark-menu ledger-sort-menu" onKeyDown={keyboard}
      onBlur={(event) => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) close() }}>
      <summary aria-label={`${label}: ${selected.label}`} title={selected.label}><span className="ledger-sort-trigger"><span className="ledger-sort-label">{selectedLabel}</span></span></summary>
      <div className="benchmark-menu-popover">
        {groups.map((group) => <div className="benchmark-menu-group" key={group.label}>{group.label !== 'Order' && <span>{group.label}</span>}
          {group.options.map((option) => <button key={option.value} type="button" className={option.value === value ? 'is-selected' : undefined}
            aria-current={option.value === value ? 'true' : undefined} onClick={() => { onSort(option.value); close(true) }}>
            <span>{option.label}</span><svg className="ledger-sort-check" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7" /></svg>
          </button>)}
        </div>)}
      </div>
    </details>
    {total > LEDGER_PAGE_SIZE && <nav className="ledger-pagination ledger-toolbar-pages" aria-label={pagesLabel}>
      <span className="ledger-page-range" aria-live="polite"><span>{page * LEDGER_PAGE_SIZE + 1}–{Math.min((page + 1) * LEDGER_PAGE_SIZE, total)}</span><span className="ledger-page-total"> / {total}</span></span>
      <div><button className="ledger-page-button" type="button" title="Previous page" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(Math.max(0, page - 1))}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5" /></svg><span className="sr-only">Previous</span></button><button className="ledger-page-button" type="button" title="Next page" aria-label="Next page" disabled={page === pageCount - 1} onClick={() => onPage(Math.min(pageCount - 1, page + 1))}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg><span className="sr-only">Next</span></button></div>
    </nav>}
  </div>
}

interface LedgerRow {
  id: string
  position: Position
  symbol: string
  qty: number
  buy: number
  costSupported: boolean
  ltp: number | null
  dayMove: number | null
  importedPrice: boolean
  value: number
  pnl: number | null
}

export function Overview({ onGoTo, onRequestImport, highlightsEntry }: { onGoTo: (view: View, anchor?: string) => void; onRequestImport: () => void; highlightsEntry?: ReactNode }) {
  const { positions, rawPositions, settings, refreshNow, snapshot, marketDataResult } = useStore()
  const chartsFirst = useMediaQuery(CHARTS_FIRST)
  const phone = useMediaQuery(NARROW_LEDGER)
  const layout = useResponsiveLayout(NARROW_LEDGER)
  // On phones the first frame holds only what fits the screen; the rest of the holdings and the charts follow it.
  const [complete, setComplete] = useState(!layout.narrow || layout.wide)
  useEffect(() => { startTransition(() => setComplete(true)) }, [])
  const [scope, setScope] = useState<Scope>('all')
  const [sort, setSort] = useState<{ field: SortField; dir: SortDir } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [refreshAvailableAt, setRefreshAvailableAt] = useState(0)
  const [, setCooldownTick] = useState(0)
  const [ledgerPage, setLedgerPage] = useState(0)
  const [expandedFundId, setExpandedFundId] = useState<string | null>(null)
  const [marketNow, setMarketNow] = useState(() => new Date())
  const [sessionOpen, setSessionOpen] = useState(false)
  const hideValues = settings.hideValues
  const navOnly = positions.length > 0 && positions.every((position) => position.type === 'mutual-fund')

  useEffect(() => {
    const timer = window.setInterval(() => setMarketNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const remaining = refreshAvailableAt - Date.now()
    if (remaining <= 0) return
    const timer = window.setTimeout(() => setCooldownTick(Date.now()), remaining)
    return () => window.clearTimeout(timer)
  }, [refreshAvailableAt])

  const onManualRefresh = async () => {
    if (refreshing || refreshAvailableAt > Date.now() || positions.length === 0) return
    setRefreshing(true)
    setRefreshError(null)
    try {
      const result = await refreshNow()
      if (!result.ok && result.reason === 'disabled') return
      if (!result.ok) {
        if (result.reason === 'failed') setRefreshError('No market quote was updated. Try again later.')
        if (result.reason === 'no-live-listings') setRefreshError('No verified NSE match is available for live prices. Imported values are retained.')
        return
      }
      setRefreshAvailableAt(Date.now() + result.retryInMs)
    } catch {
      /* keep the previous quotes on any failure */
    } finally {
      setRefreshing(false)
    }
  }

  const live = settings.allowExternalData ? snapshot.quotes : EMPTY_QUOTES
  const refreshCoolingDown = refreshAvailableAt > Date.now()
  const unmappedBse = positions.filter((position) => position.exchange === 'BSE' && !hasVerifiedNsePricing(position) && hasSupportedValuationCurrency(position))
  const importedPriceIds = new Set(positions
    .filter((position) => position.type !== 'mutual-fund' && hasSupportedValuationCurrency(position) && !resolveYahooSymbol(position))
    .map((position) => position.id).concat(unmappedBse.map((position) => position.id)))
  const mappingNotice = unmappedBse.length ? hideValues
    ? 'Some holdings use imported prices. An NSE match is needed for live updates.'
    : `${unmappedBse.length} BSE holding${unmappedBse.length === 1 ? ' uses' : 's use'} imported prices. An NSE match is needed for live updates.` : null
  const marketDataIssue = [mappingNotice, quoteRefreshIssueText(marketDataResult)].filter(Boolean).join(' ') || null

  const mask = (s: string) => privateValue(s, hideValues)

  const equityCount = positions.filter((p) => p.type !== 'mutual-fund').length
  const mfCount = positions.filter((p) => p.type === 'mutual-fund').length
  const pendingListings = positions.filter(needsInstrumentReview).length
  const oldFolios = snapshot.folios.filter((folio) => getFolioFreshness(folio, marketNow.getTime()) === 'old')
  const foliosNeedReview = oldFolios.length > 0
  const folioAge = oldFolios.length < snapshot.folios.length ? `${oldFolios.length} of ${snapshot.folios.length} folios outdated`
    : `${Math.max(...oldFolios.map((folio) => folioAgeDays(folio, marketNow.getTime())))} days old`

  const scopePositions = useMemo(
    () =>
      scope === 'all'
        ? positions
        : positions.filter((p) => (scope === 'mutual' ? p.type === 'mutual-fund' : p.type !== 'mutual-fund')),
    [positions, scope],
  )

  // Raw import rows grouped per combined holding (keyed by the merged position
  // id) so a user can expand any combined ledger row into its original entries.
  const combinedMembers = useMemo(() => combinedPositionMembers(rawPositions), [rawPositions])

  const mfSummary = useMemo(
    () => scope === 'mutual' ? computePortfolioStats(scopePositions, live) : null,
    [scope, scopePositions, live],
  )

  const fundSession = mfCount > 0 && (scope === 'mutual' || equityCount === 0)
  const sessionFolios = useMemo(() => mfCount === 0 ? null : snapshot.folios.map((folio) => ({
      ...folio,
      positions: folio.positions.filter((position) => fundSession
        ? position.type === 'mutual-fund' : position.type !== 'mutual-fund'),
    })), [snapshot.folios, mfCount, fundSession])
  const sessionHoldings = useMemo(() => sessionFolios ? investmentWorkspace.prepareHoldings(sessionFolios) : undefined, [sessionFolios])
  const scopedSession = useMemo(() => sessionFolios
    ? investmentWorkspace.readSnapshot({ folios: sessionFolios, holdings: sessionHoldings, quotes: live }) : null,
  [sessionFolios, sessionHoldings, live])
  const sessionSnapshot = scopedSession ?? snapshot
  const listingsNeedConfirmation = !fundSession && sessionSnapshot.positions.some((position) => position.type !== 'mutual-fund')
    && !sessionSnapshot.positions.some((position) => position.type !== 'mutual-fund' && resolveYahooSymbol(position))

  // Hooks are all called unconditionally — no early return may happen above these.
  const ledgerRows: LedgerRow[] = useMemo(
    () =>
      scopePositions.map((p) => {
        const price = livePriceOf(p, live)
        const value = price == null ? 0 : price * p.quantity
        const pnl = price == null ? null : value - p.invested
        return {
          id: p.id,
          position: p,
          symbol: p.type === 'mutual-fund' ? p.name || p.ticker : p.ticker,
          qty: p.quantity,
          buy: p.buyPrice,
          costSupported: hasSupportedValuationCurrency(p),
          ltp: price,
          dayMove: dailyPriceMove(p, live).delta,
          importedPrice: importedPriceIds.has(p.id),
          value,
          pnl,
        }
      }),
    [scopePositions, live],
  )

  const displayName = useMemo(() => shortHoldingNames(ledgerRows.map((row) => row.symbol)), [ledgerRows])
  const sortedRows = useMemo(() => {
    if (!sort) return ledgerRows
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...ledgerRows].sort((a, b) => {
      if (sort.field === 'symbol') return a.symbol.localeCompare(b.symbol) * dir
      if (sort.field === 'qty') return (a.qty - b.qty) * dir
      if (sort.field === 'buy') return (a.buy - b.buy) * dir
      if (sort.field === 'ltp') return ((a.ltp ?? -Infinity) - (b.ltp ?? -Infinity)) * dir
      if (sort.field === 'value') return (a.value - b.value) * dir
      const ap = a.pnl ?? -Infinity
      const bp = b.pnl ?? -Infinity
      return (ap - bp) * dir
    })
  }, [ledgerRows, sort])

  const ledgerPageCount = Math.max(1, Math.ceil(sortedRows.length / LEDGER_PAGE_SIZE))
  const visibleLedgerRows = useMemo(
    () => sortedRows.slice(ledgerPage * LEDGER_PAGE_SIZE, (ledgerPage + 1) * LEDGER_PAGE_SIZE),
    [ledgerPage, sortedRows],
  )

  useEffect(() => {
    setLedgerPage(0)
    setExpandedFundId(null)
  }, [scope, sort])

  useEffect(() => {
    if (ledgerPage >= ledgerPageCount) setLedgerPage(ledgerPageCount - 1)
  }, [ledgerPage, ledgerPageCount])

  if (positions.length === 0) {
    return <PortfolioWelcome onRequestImport={onRequestImport} headingAction={<>{highlightsEntry}<OverviewNotifications onGoTo={onGoTo} /></>} />
  }

  const dataLabels = portfolioDataLabels(sessionSnapshot)
  const dailyMove = dataLabels.sessionValue
  const dailyMoveText = dailyMove == null
    ? '—'
    : signedCurrency(dailyMove)
  const dailyMoveDirection = dailyMove == null || dailyMove === 0 ? '' : dailyMove > 0 ? 'up' : 'down'
  const sessionDate = sessionSnapshot.dailyChangeDate
    ? istLongDate.format(new Date(`${sessionSnapshot.dailyChangeDate}T00:00:00+05:30`)).replace(',', '') : null

  const toggleSort = (field: SortField) => {
    setSort((prev) => {
      if (!prev || prev.field !== field) return { field, dir: 'asc' }
      if (prev.dir === 'asc') return { field, dir: 'desc' }
      return null
    })
  }

  const sortIcon = (field: SortField) => {
    if (!sort || sort.field !== field) return '↕'
    return sort.dir === 'asc' ? '▲' : '▼'
  }

  const sortCls = (field: SortField) =>
    sort && sort.field === field ? 'th-sort th-sort--active' : 'th-sort'

  const renderHeader = (field: SortField, label: string) => (
    <th key={field} aria-sort={sort?.field === field ? sort.dir === 'asc' ? 'ascending' : 'descending' : 'none'}>
      <button className={sortCls(field)} onClick={() => toggleSort(field)}>
        {label}
        <span className="th-sort-icon">{sortIcon(field)}</span>
      </button>
    </th>
  )

  const renderScope = () => (
    <div className="seg scope-switch" role="group" aria-label="Portfolio scope">
      <button type="button" className="scope-btn" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
        All
        <span className="scope-count">{positions.length}</span>
      </button>
      <button type="button" className="scope-btn" aria-pressed={scope === 'equity'} onClick={() => setScope('equity')}>
        Equity
        <span className="scope-count">{equityCount}</span>
      </button>
      <button type="button" className="scope-btn" aria-pressed={scope === 'mutual'} onClick={() => setScope('mutual')}>
        Mutual Funds
        <span className="scope-count">{mfCount}</span>
      </button>
    </div>
  )

  const reviewChevron = <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
  // On phones the holdings carry one button for whatever they need; wider screens list it under the page title.
  const needs = [...(foliosNeedReview ? [folioAge] : []), ...(pendingListings ? [`${pendingListings} unconfirmed ${pendingListings === 1 ? 'listing' : 'listings'}`] : [])]
  const renderLedgerHeader = (toolbar?: ReactNode) => <div className="panel-head ledger-head">
    <div className="panel-head-titles"><span className="panel-title">Ledger</span>
      {phone && needs.length > 0 && <button type="button" className="ledger-action" title={needs.join(' · ')} aria-label={`Needs Action: ${needs.join(', ')}`}
        onClick={() => onGoTo('settings', foliosNeedReview ? 'manage-holdings' : 'instrument-review')}><span>Needs Action</span></button>}
    </div>
    <div className="ledger-controls">{renderScope()}{toolbar}</div>
  </div>

  // Holdings grow with every import, so they always take a full row of their own. Only the two panels whose
  // height never depends on the portfolio sit side by side.
  const holdings = (
        <div key="holdings" className="panel panel--ledger">
          {scopePositions.length === 0 ? <>{renderLedgerHeader()}<div className="ledger-empty">
            <p>No {scope === 'mutual' ? 'mutual funds' : 'equity holdings'} in this portfolio.</p>
            <button className="btn btn--secondary" type="button" onClick={() => setScope('all')}>Show all holdings</button>
          </div></> : scope === 'mutual' ? (
            <MFLedger
              rows={scopePositions}
              membersOf={combinedMembers}
              hideValues={hideValues}
              live={live}
              renderHeader={renderLedgerHeader}
              summary={mfSummary && (
                <div className="mf-summary">
                  <div className="mf-sum-item">
                    <span className="mf-sum-label">Total Investments</span>
                    <span className="mf-sum-value">{mask(formatCurrency(mfSummary.invested))}</span>
                  </div>
                  <div className="mf-sum-item">
                    <span className="mf-sum-label">Portfolio Value</span>
                    <span className="mf-sum-value">{mask(mfSummary.pricedCount ? formatCurrency(mfSummary.currentValue) : 'Unpriced')}</span>
                  </div>
                  <div className="mf-sum-item">
                    <span className="mf-sum-label">Profit / Loss</span>
                    <span className={`mf-sum-value ${gainTone(mfSummary.pnl)}`}>
                      {mask(mfSummary.pricedCount ? formatCurrency(mfSummary.pnl) : 'Unpriced')}
                    </span>
                  </div>
                  <div className="mf-sum-item">
                    <span className="mf-sum-label">P/L %</span>
                    <span className={`mf-sum-value ${gainTone(mfSummary.pnl)}`}>
                      {mfSummary.pricedCount > 0 ? mask(formatPercent(mfSummary.pnlPct)) : '—'}
                    </span>
                  </div>
                </div>
              )}
            />
          ) : (
            <>
            {renderLedgerHeader(<LedgerToolbar label="Sort holdings" groups={EQUITY_SORT_GROUPS}
                value={sort ? `${sort.field}-${sort.dir}` : 'default'}
                onSort={(value) => {
                  if (value === 'default') setSort(null)
                  else {
                    const [field, dir] = value.split('-') as [SortField, SortDir]
                    setSort({ field, dir })
                  }
                }}
                page={ledgerPage} total={sortedRows.length} onPage={setLedgerPage} pagesLabel="Ledger pages" />)}
            {layout.wide && <div className="ledger-table-scroll" tabIndex={0} role="region" aria-label="Holdings ledger">
            <table className="table table--ledger">
              <thead>
                <tr>
                  {renderHeader('symbol', 'Symbol')}
                  {renderHeader('qty', 'Qty')}
                  {renderHeader('buy', 'Buy')}
                  {renderHeader('ltp', 'Last Trade')}
                  {renderHeader('value', 'Value')}
                  {renderHeader('pnl', 'P&L')}
                </tr>
              </thead>
              <tbody>
                {visibleLedgerRows.map((r) => {
                  const pnlTone = gainTone(r.pnl)
                  const fund = r.position.type === 'mutual-fund'
                  const open = fund && expandedFundId === r.id
                  return (
                    <Fragment key={r.id}>
                    <tr className={open ? 'trow--open' : undefined}>
                      <td className="sym" title={mask(r.symbol)}>
                        <span className="ledger-name">
                          <span className="ledger-symbol-name">{mask(displayName(r.symbol))}</span>
                          {fund && <button className="ledger-caret" type="button" aria-label={`Show details for ${mask(r.symbol)}`} aria-expanded={open} onClick={() => setExpandedFundId(open ? null : r.id)}><ExpandIcon /></button>}
                        </span>
                      </td>
                      <td>{mask(fmtUnits(r.qty))}{r.position.sipEstimate && !hideValues && <SipEstimateMarker fund={r.position} />}</td>
                      <td>{mask(formatCost(r.buy, r.costSupported))}</td>
                      <td>
                        <LastTrade price={r.ltp} dayMove={r.dayMove} hideValues={hideValues} imported={r.importedPrice} quiet={fund} />
                      </td>
                      <td>{mask(r.ltp == null ? 'Unpriced' : formatCurrency(r.value))}</td>
                      <td className={r.pnl != null ? pnlTone : 'muted'}>
                        {r.pnl != null ? mask(signedCurrency(r.pnl)) : '—'}
                      </td>
                    </tr>
                    {open && <tr className="trow--nested"><td colSpan={6}><FundDetails fund={r.position} members={combinedMembers.get(r.id) ?? []} live={live} hideValues={hideValues} /></td></tr>}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            </div>}
            {layout.narrow && <div className="ledger-mobile-list">
              {(complete ? visibleLedgerRows : visibleLedgerRows.slice(0, FIRST_FRAME_ROWS)).map((row) => {
                const pnlTone = gainTone(row.pnl)
                const fund = row.position.type === 'mutual-fund'
                const open = fund && expandedFundId === row.id
                const Row = fund ? 'button' : 'div'
                return (
                  <div className="ledger-mobile-item" key={row.id}>
                    <Row className={`ledger-mobile-row ledger-mobile-row--static${fund ? ' ledger-mobile-row--fund' : ''}`} {...(fund ? { type: 'button' as const, 'aria-expanded': open, onClick: () => setExpandedFundId(open ? null : row.id) } : {})}>
                      <span className="ledger-mobile-primary">
                        <span className="ledger-name"><span className="ledger-mobile-name" title={mask(row.symbol)}>{mask(displayName(row.symbol))}</span>{fund && <ExpandIcon />}</span>
                        <span className="ledger-mobile-secondary ledger-mobile-meta">
                          <span>Qty {mask(fmtUnits(row.qty))}{row.position.sipEstimate && !hideValues && <SipEstimateMarker fund={row.position} />}</span>
                          <span className="ledger-mobile-last-trade"><span>{fund ? 'NAV' : 'LTP'}</span><LastTrade price={row.ltp} dayMove={row.dayMove} hideValues={hideValues} imported={row.importedPrice} quiet={fund} /></span>
                        </span>
                      </span>
                      <span className="ledger-mobile-primary ledger-mobile-primary--right">
                        <span className="ledger-mobile-value">{mask(row.ltp == null ? 'Unpriced' : formatCurrency(row.value))}{row.importedPrice && !hideValues && <span className="muted"> · Imported</span>}</span>
                        <span className={`ledger-mobile-secondary ${hideValues ? '' : pnlTone}`}>
                          {row.pnl == null ? 'P&L unavailable' : mask(signedCurrency(row.pnl))}
                        </span>
                      </span>
                    </Row>
                    {open && <FundDetails fund={row.position} members={combinedMembers.get(row.id) ?? []} live={live} hideValues={hideValues} />}
                  </div>
                )
              })}
            </div>}
            </>
          )}
        </div>
  )
  const charts = (
    <div key="charts" className="overview-pair">
      <div className="panel panel--portfolio">
        <Suspense fallback={<div className="portfolio-performance-placeholder" role="status">Preparing portfolio performance…</div>}>
          <PerformancePanel scope={scope} />
        </Suspense>
      </div>
      <div className="panel panel--mood"><MoodPanel enabled={settings.allowExternalData} /></div>
    </div>
  )

  return (
    <div className={hideValues ? 'peek' : undefined} style={{ display: 'contents' }}>
      <div className="page-head overview-head">
        <div className="overview-heading">
          <div className="overview-title-row">
            <h1 className="page-title">Overview</h1>
            <MarketStatus externalEnabled={settings.allowExternalData} now={marketNow}
              issue={refreshError || marketDataIssue} issueRole={refreshError ? 'alert' : 'status'} />
            <div className="overview-title-actions">
              <div className="overview-tools"><OverviewNotifications onGoTo={onGoTo} pendingListings={pendingListings} foliosNeedReview={foliosNeedReview} />
                <span className="overview-refresh-control" title={positions.length === 0 ? 'Import a portfolio first' : navOnly ? 'NAVs update at scheduled publication checks' : 'Refresh latest market prices'}>
                <button
                  className={`icon-btn${refreshing ? ' icon-btn--spinning' : ''}`}
                  onClick={onManualRefresh}
                  disabled={refreshing || refreshCoolingDown || positions.length === 0 || navOnly}
                  aria-label="Refresh prices now"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <path d="M21 3v6h-6" />
                  </svg>
                </button>
                </span>
                <PullToRefresh onRefresh={onManualRefresh} disabled={refreshing || refreshCoolingDown || positions.length === 0 || navOnly} />
              </div>
              {highlightsEntry}
            </div>
            {!phone && (foliosNeedReview || pendingListings > 0) && <div className="overview-notices">
              {foliosNeedReview && <div className="overview-review overview-review--folios" role="status">
                <button className="overview-review-action" type="button" onClick={() => onGoTo('settings', 'manage-holdings')}>
                  <span className="overview-review-note">Update folios</span>
                  <span className="overview-review-meta">21+ days old</span>
                  {reviewChevron}
                </button>
              </div>}
              {pendingListings > 0 && <div className="overview-review" role="status">
                <button className="overview-review-action" type="button" onClick={() => onGoTo('settings', 'instrument-review')}>
                  <span className="overview-review-note">Review listings</span>
                  <span className="overview-review-meta">{pendingListings} pending</span>
                  {reviewChevron}
                </button>
              </div>}
            </div>}
          </div>
        </div>
      </div>

      <div className="overview-session">
      <div className="overview-market-strip">
        <section className="scoreboard scoreboard--session-only" aria-label="Session movement">
        <div className="score score--session" role="group" aria-label="Session summary">
          <div className="score-label">
            <button type="button" id="session-move" className="session-move-toggle" title={hideValues ? undefined : dataLabels.coverageLabel} aria-expanded={sessionOpen} aria-controls="session-move-detail" onClick={() => setSessionOpen((open) => !open)}>
              <span>{fundSession ? dataLabels.isPartialSession ? 'Reported NAV move' : 'NAV move' : dataLabels.isPartialSession ? 'Reported move' : 'Session move'}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></span>
            </button>
          </div>
          <div className={`score-value${hideValues || !dailyMoveDirection ? '' : ` ${dailyMoveDirection}`}`}
            aria-label={hideValues ? 'Session movement hidden' : `${dataLabels.sessionLabel} ${fundSession ? 'published NAV' : dataLabels.isPartialSession ? 'reported holdings' : mfCount > 0 ? 'stocks + ETFs' : 'portfolio'} move: ${dailyMove == null ? 'Unavailable' : dailyMoveText}`}>
            {mask(dailyMove == null ? '—' : dailyMoveText)}
          </div>
          <div className="score-foot score-session-basis">
            {sessionDate ? <time dateTime={sessionSnapshot.dailyChangeDate!}><span className="session-weekday">{sessionDate.split(' ')[0]} </span>{sessionDate.slice(sessionDate.indexOf(' ') + 1)}</time> : fundSession ? 'Awaiting published NAVs' : listingsNeedConfirmation ? 'Confirm listings for live prices' : 'Awaiting updates'}
            {!hideValues && dataLabels.sessionTotal > 0 && (mfCount > 0 || dataLabels.isPartialSession || dataLabels.sessionTotal < sessionSnapshot.positions.length) && <span className="session-coverage">{sessionSnapshot.dailyChangeCount} of {dataLabels.sessionTotal} <span className="session-scope-long">{fundSession ? 'published NAVs' : mfCount > 0 ? 'stocks + ETFs' : dataLabels.sessionHoldings}</span><span className="session-scope-short" aria-hidden="true">{fundSession ? 'NAVs' : mfCount > 0 ? 'equity' : 'holdings'}</span></span>}
          </div>
        </div>
        </section>
        <MarketIndexTicker allowed={settings.allowExternalData} indexIds={settings.marketIndices} />
      </div>
      {sessionOpen && <SessionMoveDetail snapshot={sessionSnapshot} hideValues={hideValues} setOpen={setSessionOpen} />}
      </div>

      <div className="overview-body" data-changed={scope !== 'all' || sort || expandedFundId || refreshing || refreshCoolingDown ? '' : undefined}>
        {chartsFirst ? [charts, holdings] : [holdings, complete && charts]}
      </div>

    </div>
  )
}

/** Sits after a fund's name, so every holding's name starts on the same line. Turns over while the row is open. */
function ExpandIcon() {
  return <svg className="ledger-expand-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
}

/** Mutual-fund ledger — layout maps to the holdings export: Scheme, AMC, Folio, Units, Values, Returns, XIRR. */
function MFLedger({
  rows,
  membersOf,
  hideValues,
  live,
  summary,
  renderHeader: renderLedgerHeader,
}: {
  rows: ReturnType<typeof useStore>['positions']
  membersOf: Map<string, Position[]>
  hideValues: boolean
  live: Record<string, LiveQuote>
  summary: ReactNode
  renderHeader: (toolbar: ReactNode) => ReactNode
}) {
  const layout = useResponsiveLayout(NARROW_LEDGER)
  const [sort, setSort] = useState<{ field: string; dir: SortDir } | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const hasImportedXirr = rows.some((position) => position.xirr != null
    || membersOf.get(position.id)?.some((member) => member.xirr != null))
  const mask = (s: string) => privateValue(s, hideValues)

  const sorted = useMemo(() => {
    if (!sort) return rows
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const num = (x: PositionLike) =>
        sort.field === 'value'
          ? positionValue(x, live)
          : sort.field === 'units'
            ? x.quantity
            : sort.field === 'invested'
              ? x.invested
              : sort.field === 'xirr'
                ? x.xirr ?? -Infinity
              : positionPnlPct(x, live) ?? -Infinity
      switch (sort.field) {
        case 'scheme':
          return (a.name || a.ticker).localeCompare(b.name || b.ticker) * dir
        default:
          return (num(a) - num(b)) * dir
      }
    })
  }, [rows, sort, live])

  const pageCount = Math.max(1, Math.ceil(sorted.length / LEDGER_PAGE_SIZE))
  const visibleRows = useMemo(() => sorted.slice(page * LEDGER_PAGE_SIZE, (page + 1) * LEDGER_PAGE_SIZE), [page, sorted])

  useEffect(() => {
    setPage(0)
    setExpandedId(null)
  }, [sort])

  useEffect(() => {
    if (page >= pageCount) setPage(pageCount - 1)
  }, [page, pageCount])

  const displayName = useMemo(() => shortHoldingNames(rows.map((fund) => fund.name || fund.ticker)), [rows])

  const toggle = (field: string) =>
    setSort((prev) => {
      if (!prev || prev.field !== field) return { field, dir: 'asc' } as { field: string; dir: SortDir }
      if (prev.dir === 'asc') return { field, dir: 'desc' }
      return null
    })

  const icon = (field: string) => {
    if (!sort || sort.field !== field) return '↕'
    return sort.dir === 'asc' ? '▲' : '▼'
  }
  const cls = (field: string) =>
    sort && sort.field === field ? 'th-sort th-sort--active' : 'th-sort'

  const renderHeader = (field: string, label: string) => (
    <th key={field} className={field === 'xirr' ? 'fund-xirr' : undefined} aria-sort={sort?.field === field ? sort.dir === 'asc' ? 'ascending' : 'descending' : 'none'}>
      <button className={cls(field)} onClick={() => toggle(field)}>
        {label}
        <span className="th-sort-icon">{icon(field)}</span>
      </button>
    </th>
  )

  return (
    <>
    {renderLedgerHeader(<LedgerToolbar label="Sort funds" groups={hasImportedXirr ? FUND_SORT_GROUPS : FUND_SORT_GROUPS.filter((group) => group.label !== 'Imported return')}
        value={sort ? `${sort.field}-${sort.dir}` : 'default'}
        onSort={(value) => {
          if (value === 'default') setSort(null)
          else {
            const [field, dir] = value.split('-') as [string, SortDir]
            setSort({ field, dir })
          }
        }}
        page={page} total={sorted.length} onPage={setPage} pagesLabel="Mutual fund ledger pages" />)}
    {summary}
    {layout.wide && <div className="ledger-table-scroll" tabIndex={0} role="region" aria-label="Mutual fund ledger">
    <table className="table table--funds">
      <thead>
        <tr>
          {renderHeader('scheme', 'Scheme')}
          {renderHeader('units', 'Units')}
          {renderHeader('invested', 'Invested')}
          {renderHeader('value', 'Value')}
          {renderHeader('returns', 'Returns')}
          {hasImportedXirr && renderHeader('xirr', 'XIRR')}
          <th className="fund-folio">AMC / Folio</th>
        </tr>
      </thead>
      <tbody>
        {visibleRows.map((p) => {
          const value = positionValue(p, live)
          const returns = positionPnlPct(p, live)
          const members = membersOf.get(p.id) ?? []
          const expandable = members.length > 1
          const open = expandedId === p.id
          return (
            <Fragment key={p.id}>
              <tr className={open ? 'trow--open' : undefined}>
                <td className="sym">
                  <span className="ledger-name">
                    <span className="mf-name" data-full={mask(p.name || p.ticker)}>
                      {mask(displayName(p.name || p.ticker))}
                    </span>
                    <button
                      className="ledger-caret"
                      type="button"
                      onClick={() => setExpandedId(open ? null : p.id)}
                      aria-expanded={open}
                      aria-label={`Show details for ${mask(p.name || p.ticker)}`}
                      title={expandable ? `${members.length} entries merged into this row` : undefined}
                    >
                      <ExpandIcon />
                    </button>
                  </span>
                </td>
                <td>{mask(fmtUnits(p.quantity))}{p.sipEstimate && !hideValues && <SipEstimateMarker fund={p} />}</td>
                <td>{mask(formatCost(p.invested, hasSupportedValuationCurrency(p)))}</td>
                <td>{mask(livePriceOf(p, live) == null ? 'Unpriced' : formatCurrency(value))}</td>
                <td className={livePriceOf(p, live) == null ? 'muted' : gainTone(value - p.invested)}>
                  {returns == null ? '—' : mask(formatPercent(returns))}
                </td>
                {hasImportedXirr && <td className={`fund-xirr ${p.xirr != null ? gainTone(p.xirr) : 'muted'}`} title={expandable ? 'Merged XIRR requires dated cash flows. Expand to view imported entry XIRRs.' : undefined}>
                  {p.xirr != null ? mask(formatPercent(p.xirr)) : '—'}
                </td>}
                <td className="muted fund-folio">
                  {mask([p.amc, p.folio].filter(Boolean).join(' · ') || '—')}
                </td>
              </tr>
              {open && (
                <tr className="trow--nested">
                  <td colSpan={hasImportedXirr ? 7 : 6}>
                    <FundDetails fund={p} members={members} live={live} hideValues={hideValues} />
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </table>
    </div>}
    {layout.narrow && <div className="ledger-mobile-list">
      {visibleRows.map((fund) => {
        const value = positionValue(fund, live)
        const returns = positionPnlPct(fund, live)
        const members = membersOf.get(fund.id) ?? []
        const open = expandedId === fund.id
        return (
          <div className="ledger-mobile-item" key={fund.id}>
            <button className="ledger-mobile-row" type="button" onClick={() => setExpandedId(open ? null : fund.id)} aria-expanded={open}>
              <span className="ledger-mobile-primary">
                <span className="ledger-name"><span className="ledger-mobile-name" title={mask(fund.name || fund.ticker)}>{mask(displayName(fund.name || fund.ticker))}</span><ExpandIcon /></span>
                <span className="ledger-mobile-secondary">{mask(fmtUnits(fund.quantity))} units{fund.sipEstimate && !hideValues && <SipEstimateMarker fund={fund} />}{!hideValues && fund.amc ? ` · ${fund.amc}` : ''}</span>
              </span>
              <span className="ledger-mobile-primary ledger-mobile-primary--right">
                <span className="ledger-mobile-value">{mask(livePriceOf(fund, live) == null ? 'Unpriced' : formatCurrency(value))}</span>
                <span className={`ledger-mobile-secondary ${hideValues ? '' : gainTone(returns ?? null)}`}>
                  {returns == null ? 'Return unavailable' : mask(formatPercent(returns))}
                </span>
              </span>
            </button>
            {open && <FundDetails fund={fund} members={members} live={live} hideValues={hideValues} />}
          </div>
        )
      })}
    </div>}
    </>
  )
}

function sipEstimateText(estimate: NonNullable<Position['sipEstimate']>): string {
  const count = `${estimate.instalments} SIP instalment${estimate.instalments === 1 ? '' : 's'}`
  const since = estimate.since ? ` after your ${dateFormatter({ day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${estimate.since}T12:00:00Z`))} import` : ''
  return `Includes ${count} you added${since}: +${fmtUnits(estimate.units)} units, ${formatCurrency(estimate.amount)}. Estimated from published NAVs until your next import confirms them.`
}

/** Marks a fund whose quantity and invested amount include SIP estimates. */
function SipEstimateMarker({ fund }: { fund: Position }) {
  return <span className="sip-est-marker" title={sipEstimateText(fund.sipEstimate!)}>SIP est.</span>
}

function FundDetails({ fund, members, live, hideValues }: { fund: Position; members: Position[]; live: Record<string, LiveQuote>; hideValues: boolean }) {
  const { sipPlans, folios, setSipEstimatesAdded, workspaceReadOnly } = useStore()
  const mask = (text: string) => privateValue(text, hideValues)
  const sipRows = fund.mfScheme ? sipEntriesForFund(sipPlans, folios, fund.mfScheme.code) : []
  const estimate = fund.sipEstimate
  // Imported entries exclude the estimates the user added, so both can be compared side by side.
  const imported = members.length > 1 ? members : [estimate
    ? { ...fund, quantity: fund.quantity - estimate.units, invested: fund.invested - estimate.amount, buyPrice: fund.quantity > estimate.units ? (fund.invested - estimate.amount) / (fund.quantity - estimate.units) : fund.buyPrice, sipEstimate: undefined }
    : fund]
  return <div className="ledger-mobile-detail ledger-fund-detail">
    <div className="ledger-mobile-detail-wide"><span>Scheme</span><strong>{mask(fund.name || fund.ticker)}</strong></div>
    <div className="ledger-fund-facts">
      <div><span>Invested</span><strong>{mask(formatCost(fund.invested, hasSupportedValuationCurrency(fund)))}</strong></div>
      {fund.xirr != null && <div><span>Imported XIRR</span><strong>{mask(formatPercent(fund.xirr))}</strong></div>}
      {fund.amc && <div className="ledger-fund-amc"><span>AMC</span><strong>{mask(fund.amc)}</strong></div>}
      {fund.folio && <div><span>Folio</span><strong>{mask(fund.folio)}</strong></div>}
    </div>
    {fund.sipEstimate && !hideValues && <p className="ledger-sip-note">{sipEstimateText(fund.sipEstimate)}</p>}
    {(members.length > 1 || sipRows.length > 0) && <LedgerMembers members={imported} live={live} hideValues={hideValues}
      sip={sipRows.length ? { rows: sipRows, fund, readOnly: workspaceReadOnly, onChange: (rows, added) => setSipEstimatesAdded(rows[0].planId, rows.map((row) => row.date), added) } : undefined} />}
  </div>
}

type SipEntriesProps = { rows: SipEntry[]; fund: Position; readOnly: boolean; onChange: (rows: SipEntry[], added: boolean) => void }
const sipEntryDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))

/** Original import entries behind a combined holding. */
function LedgerMembers({
  members,
  live,
  hideValues,
  sip,
}: {
  members: Position[]
  live: Record<string, LiveQuote>
  hideValues: boolean
  sip?: SipEntriesProps
}) {
  const mask = (s: string) => privateValue(s, hideValues)
  const anyFolio = !!sip || members.some((m) => (m.folio ?? '').trim() !== '')
  const hasFundEntries = members.some((m) => m.type === 'mutual-fund')
  const waiting = sip?.rows.filter((row) => row.state === 'estimate') ?? []
  const sipPrice = sip ? livePriceOf(sip.fund, live) : null
  const title = [members.length > 1 ? `Merged ${members.length} entries` : 'Imported entry', sip ? `${sip.rows.length} SIP ${sip.rows.length === 1 ? 'entry' : 'entries'}` : ''].filter(Boolean).join(' · ')
  return (
    <div className="ledger-members">
      <div className="ledger-members-title">{title}{waiting.length > 1 && !hideValues && <button type="button" className="ledger-sip-add-all" disabled={sip!.readOnly} onClick={() => sip!.onChange(waiting, true)}>Add all ({waiting.length})</button>}</div>
      {hasFundEntries && <p className="hint">Imported XIRRs belong to individual entries. A merged XIRR requires dated cash flows.</p>}
      <table className="table table--nested">
        <thead>
          <tr>
            <th>Qty</th>
            <th>Buy</th>
            <th>Invested</th>
            <th>Value</th>
            <th>P&L</th>
            {hasFundEntries && <th>XIRR</th>}
            {anyFolio && <th>Folio</th>}
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            const v = positionValue(m, live)
            const pnl = positionPnl(m, live)
            const pnlTone = gainTone(pnl)
            return (
              <tr key={m.id}>
                <td data-label="Qty">{mask(fmtUnits(m.quantity))}</td>
                <td data-label="Buy">{mask(formatCost(m.buyPrice, hasSupportedValuationCurrency(m)))}</td>
                <td data-label="Invested">{mask(formatCost(m.invested, hasSupportedValuationCurrency(m)))}</td>
                <td data-label="Value">{mask(livePriceOf(m, live) == null ? 'Unpriced' : formatCurrency(v))}</td>
                <td data-label="P&L" className={pnl != null ? pnlTone : 'muted'}>
                  {pnl != null ? mask(signedCurrency(pnl)) : '—'}
                </td>
                {hasFundEntries && <td data-label="XIRR" className={m.xirr == null ? 'muted' : gainTone(m.xirr)}>{m.xirr == null ? '—' : mask(formatPercent(m.xirr))}</td>}
                {anyFolio && <td data-label="Folio" className="muted">{mask((m.folio ?? '').trim() || '—')}</td>}
              </tr>
            )
          })}
          {sip?.rows.map((row) => {
            const value = sipPrice == null ? null : row.units * sipPrice
            const pnl = value == null ? null : value - row.amount
            const pending = row.state === 'estimate' || row.state === 'added'
            return (
              <tr key={row.date} className="ledger-sip-row" data-state={row.state}>
                <td data-label="Qty">{mask(fmtUnits(row.units))}</td>
                <td data-label="NAV">{mask(formatCurrency(row.nav))}</td>
                <td data-label="Invested">{mask(formatCurrency(row.amount))}</td>
                <td data-label="Value">{value == null ? 'Unpriced' : mask(formatCurrency(value))}</td>
                <td data-label="P&L" className={pnl != null ? gainTone(pnl) : 'muted'}>{pnl != null ? mask(signedCurrency(pnl)) : '—'}</td>
                {hasFundEntries && <td data-label="XIRR" className="muted">—</td>}
                <td data-label="Folio" className="ledger-sip-cell">
                  <span title={row.navDate !== row.date ? `SIP on ${sipEntryDate(row.date)}, NAV of ${sipEntryDate(row.navDate)}` : undefined}>
                    {row.state === 'matched' ? 'Matched' : row.state === 'in-import' ? 'In import' : 'Est.'} {sipEntryDate(row.date)}
                  </span>
                  {pending && !hideValues && <button type="button" className="ledger-sip-toggle" data-added={row.state === 'added'} disabled={sip.readOnly}
                    aria-label={row.state === 'added' ? `Remove ${sipEntryDate(row.date)} SIP estimate from holdings` : `Add ${sipEntryDate(row.date)} SIP estimate to holdings`}
                    title={row.state === 'added' ? 'Added to holdings. Click to remove.' : 'Add to holdings'}
                    onClick={() => sip.onChange([row], row.state !== 'added')}>{row.state === 'added' ? '✓' : '+'}</button>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

type PositionLike = ReturnType<typeof useStore>['positions'][number]

// Cached: toLocaleString with options builds a new formatter on every call, which ran for every ledger row on every poll.
const unitsFormat = numberFormatter({ maximumFractionDigits: 2 })
function fmtUnits(n: number): string {
  return unitsFormat.format(n)
}

function moveTrend(move: number | null): string {
  return move == null || move === 0 ? 'muted' : move > 0 ? 'up' : 'down'
}

/** Zero is neither a gain nor a loss. */
/** `quiet` drops the placeholder dash: a fund without a new NAV has no move to report. */
function LastTrade({ price, dayMove, hideValues, imported = false, quiet = false }: { price: number | null; dayMove: number | null; hideValues: boolean; imported?: boolean; quiet?: boolean }) {
  const trend = moveTrend(dayMove)
  return (
    <span className="last-trade">
      <span className={`ltp ltp--${trend}`}>
        {!hideValues && dayMove != null && dayMove !== 0 && <span className="ltp-arrow" aria-hidden="true">{dayMove > 0 ? '▲' : '▼'}</span>}
        {privateValue(price == null ? '—' : formatCurrency(price), hideValues)}
      </span>
      {(hideValues || imported || dayMove != null || !quiet) && <span className={`last-trade-move ${imported ? 'last-trade-source' : ''} ${hideValues ? 'muted' : trend}`} aria-label={hideValues ? 'Day move hidden' : imported ? 'Price source' : 'Day move'}>
        {privateValue(imported ? 'Imported' : dayMove == null ? '—' : signedCurrency(dayMove), hideValues)}
      </span>}
    </span>
  )
}
