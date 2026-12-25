import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { LiveQuote, Mode, Position } from '../types'
import type { View } from '../useStore'
import { useStore } from '../useStore'
import { dateFormatter, numberFormatter } from '../formatters'
import { assetTypeLabel, instrumentLabel, shortHoldingNames } from '../instruments'
import { marketLinks, reviewQuestions, type ResearchLink } from '../research'
import { monogramTile } from '../logos'
import { privateValue, visibleQuotes } from '../privacy'
import { dailyPriceMove, effectivePrice, formatCurrency, gainTone, hasSupportedValuationCurrency, positionPnl, positionPnlPct, positionValue, quoteKey, signedCurrency, signedPercent } from '../valuation'
import { useMediaQuery } from '../useMediaQuery'
import { useMonitor } from '../useMonitor'
import { PortfolioWelcome } from './PortfolioWelcome'
import { HistoryPanel } from './HistoryPanel'
import { ResearchSourceIcon } from './ResearchSourceIcon'
import { ActionIcon } from './ActionIcon'
import { HiddenValuesState } from './HiddenValuesState'
import { SelectControl, type SelectControlOption } from './SelectControl'
import { RESEARCH_RESELECT_EVENT, useResearchNavigation, type ResearchSort } from './useResearchNavigation'
import { ResearchWatchRules } from './ResearchWatchRules'
import './research.css'

const PAGE_SIZE = 50
/** One pane at a time below this width. research.css switches its layout at the same value. */
const NARROW = '(max-width: 1099px)'
const DATE_FORMAT = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' })
const QUANTITY_FORMAT = numberFormatter({ maximumFractionDigits: 4 })
const ASSET_TYPES = ['stock', 'mutual-fund', 'etf', 'other'] as const
const ASSET_FILTERS: Record<Position['type'], string> = { stock: 'Stocks', 'mutual-fund': 'Funds', etf: 'ETFs', other: 'Other' }
const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'sources', label: 'Sources' }] as const

function groupLabel(position: Position): string {
  return position.type === 'mutual-fund' ? position.category || 'Uncategorized funds' : position.sector || 'Uncategorized holdings'
}

/** The line under a holding's name in the list: what it is, without repeating the exchange on every row. */
function rowDetail(position: Position): string {
  if (position.type === 'mutual-fund') return position.category || 'Mutual fund'
  return [instrumentLabel(position), position.type === 'stock' ? position.sector : assetTypeLabel(position.type)].filter(Boolean).join(' · ')
}

function dossierDetail(position: Position): string {
  const parts = position.type === 'mutual-fund' ? [position.category || 'Mutual fund', position.amc]
    : [instrumentLabel(position), position.exchange || 'NSE', position.type === 'stock' ? position.sector : assetTypeLabel(position.type)]
  return parts.filter(Boolean).join(' · ')
}

function usableQuote(quote: LiveQuote | undefined): LiveQuote | undefined {
  return quote && Number.isFinite(quote.price) && quote.price >= 0 ? quote : undefined
}

function priceSource(position: Position, quote: LiveQuote | undefined): string {
  if (quote) return `${quote.source === 'nav' ? 'NAV' : quote.source === 'nse-close' ? 'NSE close' : 'Yahoo quote'} · ${Number.isFinite(quote.at) ? DATE_FORMAT.format(quote.at) : 'date unknown'}`
  const imported = position.priceAsOf ? Date.parse(`${position.priceAsOf}T00:00:00`) : NaN
  return `From your import · ${Number.isFinite(imported) ? DATE_FORMAT.format(imported) : 'date unknown'}`
}

interface Row { position: Position; value: number | null; pnlPct: number | null }

function compareRows(sort: ResearchSort) {
  return (a: Row, b: Row) => {
    const first = sort === 'value' ? a.value : sort === 'return' ? a.pnlPct : null
    const second = sort === 'value' ? b.value : sort === 'return' ? b.pnlPct : null
    return (first === second ? 0 : (second ?? -Infinity) - (first ?? -Infinity))
      || (a.position.name || a.position.ticker).localeCompare(b.position.name || b.position.ticker)
  }
}

export function ResearchView({ onRequestImport, onGoTo, active = true, onUrlChange }: {
  onRequestImport: () => void;
  onGoTo?: (view: View, position?: Position) => void; active?: boolean; onUrlChange?: (url: string) => void
}) {
  const { positions, liveQuotes, settings } = useStore()
  const monitor = useMonitor()
  const narrow = useMediaQuery(NARROW)
  const hide = settings.hideValues
  const mask = (text: string) => privateValue(text, hide)
  const { navigation, updateNavigation, returnToHoldings } = useResearchNavigation(active, onUrlChange)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const dossierRef = useRef<HTMLElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const listPanelRef = useRef<HTMLElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const backBarRef = useRef<HTMLDivElement>(null)
  const previousHolding = useRef(navigation.holding)
  const listScroll = useRef(0)
  const [headingPassed, setHeadingPassed] = useState(false)

  const quotes = useMemo(() => visibleQuotes(settings.allowExternalData, liveQuotes), [settings.allowExternalData, liveQuotes])
  const singleCurrency = useMemo(() => new Set(positions.map((position) => position.currency || 'INR')).size === 1, [positions])
  const rows = useMemo<Row[]>(() => positions.map((position) => ({
    position, value: effectivePrice(position, quotes) == null ? null : positionValue(position, quotes), pnlPct: positionPnlPct(position, quotes),
  })), [positions, quotes])
  const sort: ResearchSort = hide || (navigation.sort === 'value' && !singleCurrency) ? 'name' : navigation.sort
  const ordered = useMemo(() => [...rows].sort(compareRows(sort)), [rows, sort])

  const types = useMemo(() => ASSET_TYPES.filter((type) => positions.some((position) => position.type === type)), [positions])
  // Hidden mode ignores the search and filters, so the number of rows gives nothing away. Unknown values in a link fall back to all.
  const asset = !hide && types.some((type) => type === navigation.asset) ? navigation.asset : 'all'
  const groupOptions = useMemo<SelectControlOption[]>(() => {
    const list = (fund: boolean) => [...new Set(positions.filter((position) => (position.type === 'mutual-fund') === fund && (asset === 'all' || position.type === asset)).map(groupLabel))].sort()
    const sectors = list(false), categories = list(true)
    return [{ value: 'all', label: !sectors.length ? 'All categories' : 'All sectors' },
      ...sectors.map((value) => ({ value, label: value, group: 'Sectors' })),
      ...categories.filter((value) => !sectors.includes(value)).map((value) => ({ value, label: value, group: 'Fund categories' }))]
  }, [positions, asset])
  const group = !hide && groupOptions.some((option) => option.value === navigation.group) ? navigation.group : 'all'
  const query = hide ? '' : navigation.query.trim()
  const filtered = useMemo(() => {
    const text = query.toLowerCase()
    return ordered.filter(({ position }) => (!text || `${position.name} ${position.ticker} ${position.isin || ''} ${groupLabel(position)}`.toLowerCase().includes(text))
      && (asset === 'all' || position.type === asset) && (group === 'all' || groupLabel(position) === group))
  }, [ordered, query, asset, group])
  // Nearly every company ends in "Limited"; dropping it leaves room for the part that tells holdings apart.
  const displayName = useMemo(() => {
    const short = shortHoldingNames(positions.map((position) => position.name || position.ticker))
    return (name: string) => short(name).replace(/\s+(?:Limited|Ltd\.?)$/i, '')
  }, [positions])

  // Beside the list, the first holding is open until one is chosen. Searching and sorting do not swap it.
  // Chosen when the screen is opened: it is drawn before that, when the portfolio may still be empty or change.
  const initialId = useRef<string | undefined>(undefined)
  if (active) initialId.current ??= ordered[0]?.position.id
  const fallback = narrow ? undefined : positions.find((position) => position.id === initialId.current) ?? ordered[0]?.position
  const selected = navigation.holding ? positions.find((position) => position.id === navigation.holding) : fallback
  const selectedId = selected?.id
  const selectedIndex = navigation.holding ? filtered.findIndex(({ position }) => position.id === navigation.holding) : -1
  const limit = PAGE_SIZE * Math.max(navigation.page + 1, Math.ceil((selectedIndex + 1) / PAGE_SIZE))
  const visibleRows = filtered.slice(0, limit)
  const remaining = filtered.length - visibleRows.length
  const filtersApplied = asset !== 'all' || group !== 'all'
  const importedCount = settings.allowExternalData ? filtered.filter(({ position }) => !quotes[quoteKey(position)]).length : 0

  const quote = selected && usableQuote(quotes[quoteKey(selected)])
  const price = selected ? effectivePrice(selected, quotes) : null
  const value = selected && price != null ? positionValue(selected, quotes) : null
  const pnl = selected ? positionPnl(selected, quotes) : null
  const pnlPct = selected ? positionPnlPct(selected, quotes) : null
  const move = selected ? dailyPriceMove(selected, quotes) : { delta: null, pct: null }
  const totalValue = rows.reduce((total, row) => total + (row.value ?? 0), 0)
  const weight = singleCurrency && rows.every((row) => row.value != null) && totalValue > 0 && value != null ? value / totalValue * 100 : null
  const watchLevels = useMemo(() => !selected || selected.identityIssue || !hasSupportedValuationCurrency(selected) ? [] : monitor.rules
    .filter((rule) => rule.holdingId === selected.id && rule.active && !rule.unresolved && rule.condition !== 'daily_move')
    .map((rule) => ({ value: rule.threshold, label: rule.condition === 'price_above' ? 'Alert above' : 'Alert below', color: rule.condition === 'price_above' ? 'var(--pct-up)' : 'var(--pct-down)' })), [monitor.rules, selected])

  const showList = !narrow || !navigation.holding
  const showDossier = !narrow || Boolean(navigation.holding)

  // Opening a holding moves to its heading; going back returns to the row it was opened from.
  useEffect(() => {
    if (!active || !positions.length) return
    if (navigation.holding) {
      headingRef.current?.focus({ preventScroll: true })
      if (narrow) window.scrollTo(0, 0)
      else {
        const top = dossierRef.current?.getBoundingClientRect().top ?? 0
        if (top < 0) window.scrollTo(0, Math.max(0, window.scrollY + top - 20))
      }
    } else if (previousHolding.current) {
      const rowButtons = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-holding-id]') || [])]
      // Beside the dossier, focus the row it shows. On a phone, the row that was opened.
      const row = rowButtons.find((button) => narrow ? button.dataset.holdingId === previousHolding.current : button.getAttribute('aria-current') === 'true')
      ;(row ?? rowButtons[0])?.focus({ preventScroll: true })
      if (narrow) window.scrollTo(0, listScroll.current)
    }
    previousHolding.current = navigation.holding
  // A resize across the breakpoint must not move the page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation.holding, active, positions.length === 0])

  // A new order or a new set of rows is read from its top.
  const listing = JSON.stringify([query, asset, group, sort])
  const shownListing = useRef(listing)
  useLayoutEffect(() => {
    if (shownListing.current === listing) return
    shownListing.current = listing
    if (!active || !listRef.current) return
    listRef.current.scrollTop = 0
    const panel = listPanelRef.current, toolbar = toolbarRef.current
    if (!narrow || !panel || !toolbar) return
    const top = panel.getBoundingClientRect().top - (parseFloat(getComputedStyle(toolbar).top) || 0)
    if (top < 0) window.scrollTo(0, Math.max(0, window.scrollY + top))
  }, [listing, active, narrow])

  // Beside the dossier the list scrolls on its own, so keep the open holding's row in sight without moving the page.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!active || narrow || !list || !navigation.holding) return
    const row = list.querySelector<HTMLElement>('[aria-current="true"]')
    if (!row) return
    const bounds = list.getBoundingClientRect(), at = row.getBoundingClientRect()
    if (at.top < bounds.top) list.scrollTop -= bounds.top - at.top + 8
    else if (at.bottom > bounds.bottom) list.scrollTop += at.bottom - bounds.bottom + 8
  }, [navigation.holding, active, narrow])

  // Phones: the back bar names the holding once its heading has scrolled away.
  useEffect(() => {
    const heading = headingRef.current
    setHeadingPassed(false)
    if (!active || !narrow || !heading || typeof IntersectionObserver !== 'function') return
    const bar = backBarRef.current
    const covered = bar ? Math.round((parseFloat(getComputedStyle(bar).top) || 0) + bar.offsetHeight) : 0
    const observer = new IntersectionObserver(([entry]) => setHeadingPassed(!entry.isIntersecting && entry.boundingClientRect.top < covered), { rootMargin: `-${covered}px 0px 0px` })
    observer.observe(heading)
    return () => observer.disconnect()
  }, [selectedId, narrow, active])

  useEffect(() => {
    if (!active || !narrow || !navigation.holding) return
    const close = (event: Event) => { event.preventDefault(); returnToHoldings() }
    window.addEventListener(RESEARCH_RESELECT_EVENT, close)
    return () => window.removeEventListener(RESEARCH_RESELECT_EVENT, close)
  })

  function openHolding(position: Position) {
    if (navigation.holding === position.id) { headingRef.current?.focus(); return }
    if (!navigation.holding) listScroll.current = window.scrollY
    updateNavigation({ holding: position.id, tab: narrow ? 'overview' : navigation.tab }, !navigation.holding)
  }

  function showTab(tab: typeof TABS[number]['id'], focus = false) {
    updateNavigation({ tab })
    if (focus) document.getElementById(`rd-tab-${tab}`)?.focus({ preventScroll: true })
    // Start the new section from its top when the tabs have scrolled away.
    const tabs = tabsRef.current
    const clearance = narrow ? 100 : 20
    if (tabs && tabs.getBoundingClientRect().top < clearance) window.scrollTo(0, Math.max(0, window.scrollY + tabs.getBoundingClientRect().top - clearance))
  }

  function clearFilters() {
    updateNavigation({ query: '', asset: 'all', group: 'all', page: 0 })
    // The button goes away with the empty state. On a phone the search box would bring the keyboard up.
    requestAnimationFrame(() => (narrow ? listRef.current?.querySelector<HTMLButtonElement>('.rd-holding') : searchRef.current)?.focus({ preventScroll: true }))
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && query && filtered[0]) { event.preventDefault(); openHolding(filtered[0].position) }
    else if (event.key === 'ArrowDown') { event.preventDefault(); listRef.current?.querySelector<HTMLButtonElement>('.rd-holding')?.focus() }
  }

  function onListKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.rd-holding')]
    const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)]
    if (next) { event.preventDefault(); next.focus() }
  }

  if (!positions.length) return <PortfolioWelcome variant="research" onRequestImport={onRequestImport} />

  const amount = (number: number | null, fallbackText = 'Unavailable') => mask(number == null || (selected && !hasSupportedValuationCurrency(selected)) ? fallbackText : formatCurrency(number))
  const isFund = !hide && selected?.type === 'mutual-fund'
  const links = selected && !hide ? marketLinks(selected) : []
  // Fund-specific questions would reveal the asset type while details are hidden.
  const questions = selected ? reviewQuestions(hide ? 'other' : selected.type) : []
  const awaitingNav = isFund && !quote && settings.allowExternalData && Boolean(selected?.mfScheme)

  return <div className="research-desk">
    <header className={showList ? 'rd-page-head' : 'sr-only'}>
      <h1 className="page-title">Research</h1>
      {!settings.allowExternalData && <span className="rd-page-status"><i className="rd-status-dot" />Market data paused</span>}
    </header>
    <div className="rd-workspace">
      {showList && <aside className="rd-list-panel" aria-label="Research holdings" ref={listPanelRef}>
        <div className="rd-toolbar" role="search" aria-label="Find an investment" ref={toolbarRef}>
          <label className="rd-search"><SearchIcon /><input ref={searchRef} type="search" enterKeyHint="search" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={hide ? '' : navigation.query} disabled={hide} maxLength={200} placeholder={hide ? 'Show values to search' : 'Search holdings'} aria-label="Search research holdings"
            onKeyDown={onSearchKey} onChange={(event) => updateNavigation({ query: event.target.value, page: 0 })} /></label>
          {!hide && types.length > 1 && <div className="seg rd-types" role="group" aria-label="Filter by asset type">
            {(['all', ...types] as const).map((type) => <button type="button" key={type} aria-pressed={asset === type} onClick={() => updateNavigation({ asset: type, group: 'all', page: 0 })}>{type === 'all' ? 'All' : ASSET_FILTERS[type]}</button>)}
          </div>}
          <div className="rd-list-head"><span role="status">{hide ? 'Details are hidden' : filtered.length === positions.length ? `${positions.length} ${positions.length === 1 ? 'holding' : 'holdings'}` : `${filtered.length} of ${positions.length}`}</span>
            {!hide && positions.length > 1 && <div className="rd-selects">
              {groupOptions.length > 2 && <SelectControl label="Filter by sector or category" value={group} options={groupOptions} menuClassName="rd-select-menu" onChange={(next) => updateNavigation({ group: next, page: 0 })} />}
              <SelectControl label="Sort holdings by" value={sort} menuClassName="rd-select-menu" options={[{ value: 'name', label: 'Name' }, ...(singleCurrency ? [{ value: 'value', label: 'Value' }] : []), { value: 'return', label: 'Return' }]} onChange={(next) => updateNavigation({ sort: next as ResearchSort, page: 0 })} />
            </div>}
          </div>
        </div>
        <div className="rd-holding-list" ref={listRef} onKeyDown={onListKey}>
          {visibleRows.map(({ position, value: rowValue, pnlPct: rowReturn }) => <button type="button" className="rd-holding" key={position.id} data-holding-id={position.id} aria-current={selectedId === position.id ? 'true' : undefined} onClick={() => openHolding(position)}>
            <Avatar position={position} mode={settings.mode} hidden={hide} />
            <span className="rd-holding-copy"><strong title={mask(position.name || position.ticker)}>{mask(displayName(position.name || position.ticker))}</strong><span>{mask(rowDetail(position))}</span></span>
            <span className="rd-holding-figures"><strong>{mask(rowValue == null ? 'Unpriced' : formatCurrency(rowValue))}</strong>{!hide && rowReturn != null && <span className={gainTone(rowReturn) || 'muted'}><span className="sr-only">Return </span>{signedPercent(rowReturn)}</span>}</span>
          </button>)}
          {!visibleRows.length && <div className="rd-list-empty">
            <strong>{query ? <>No holdings match “{query}”</> : 'No holdings match these filters'}</strong>
            <p>Research covers the investments in your portfolio.</p>
            <button type="button" className="btn btn--secondary" onClick={clearFilters}>{query && !filtersApplied ? 'Clear search' : 'Clear search and filters'}</button>
          </div>}
          {remaining > 0 && <button type="button" className="rd-more" onClick={() => updateNavigation({ page: Math.ceil(limit / PAGE_SIZE) })}>Show {Math.min(PAGE_SIZE, remaining)} more</button>}
        </div>
        <p className="rd-list-foot">{!hide && filtered.length > 0 && <span>Returns since purchase{importedCount > 0 && ` · ${importedCount} at imported prices`}</span>}Research guidance, not a buy or sell signal.</p>
      </aside>}
      {showDossier && <article className="rd-dossier" aria-label="Selected investment dossier" ref={dossierRef}>
        {narrow && <div className="rd-back-bar" ref={backBarRef} data-named={headingPassed || undefined}>
          <button className="rd-back" type="button" onClick={returnToHoldings}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>Holdings</button>
          {selected && <span className="rd-back-name" aria-hidden="true">{mask(displayName(selected.name || selected.ticker))}</span>}
        </div>}
        {!selected ? <div className="rd-detail-empty"><SearchIcon /><h2 ref={headingRef} tabIndex={-1}>Holding no longer available</h2><p>The holding may have been removed. Choose another investment from your holdings.</p>{!narrow && <button type="button" className="btn btn--secondary" onClick={returnToHoldings}><ActionIcon name="holdings" />Return to holdings</button>}</div> : <>
          <header className="rd-dossier-head">
            <Avatar position={selected} mode={settings.mode} hidden={hide} />
            <div className="rd-identity"><h2 ref={headingRef} tabIndex={-1}>{mask(selected.name || selected.ticker)}</h2><p>{mask(dossierDetail(selected))}</p></div>
            <div className="rd-price">
              <span className="rd-price-now"><span className="sr-only">Current price </span>{amount(price, 'No price')}</span>
              {!hide && move.pct != null && <span className={`rd-price-move ${gainTone(move.pct) || 'muted'}`}>{move.delta != null && `${signedCurrency(move.delta)} `}({signedPercent(move.pct)})<span className="rd-price-span"> 1D</span></span>}
              <small>{hide ? '' : price == null ? 'Price unavailable' : priceSource(selected, quote)}</small>
            </div>
          </header>
          <div className="rd-tabs" ref={tabsRef}><div className="seg" role="tablist" aria-label="Investment research sections">{TABS.map((tab) => <button type="button" role="tab" id={`rd-tab-${tab.id}`} aria-selected={navigation.tab === tab.id} aria-controls="rd-tab-panel" tabIndex={navigation.tab === tab.id ? 0 : -1} key={tab.id} onClick={() => showTab(tab.id)} onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const index = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : (TABS.findIndex((item) => item.id === navigation.tab) + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length
            showTab(TABS[index].id, true)
          }}>{tab.label}</button>)}</div></div>
          <div className="rd-tab-content" id="rd-tab-panel" role="tabpanel" aria-labelledby={`rd-tab-${navigation.tab}`}>
            {navigation.tab === 'overview' && <div className="rd-overview">
              <div className="rd-main">
                {!hide && <section className="rd-section rd-history"><HistoryPanel position={selected} active={active} watchLevels={watchLevels} /></section>}
                <section className="rd-section" aria-labelledby="rd-position-title">
                  <h3 id="rd-position-title">Your position</h3>
                  <dl className="rd-metrics">
                    <Metric label="Current value" value={amount(value, 'Unpriced')} />
                    <Metric label="Unrealised return" value={mask(pnl == null || pnlPct == null ? 'Unavailable' : signedCurrency(pnl))} detail={hide || pnl == null || pnlPct == null ? undefined : signedPercent(pnlPct)} movement={hide ? '' : gainTone(pnl)} />
                    <Metric label="Invested" value={amount(selected.invested)} />
                    <Metric label={isFund ? 'Average NAV' : 'Average cost'} value={amount(Number.isFinite(selected.buyPrice) && selected.buyPrice > 0 ? selected.buyPrice : null)} />
                    <Metric label={isFund ? 'Units' : 'Quantity'} value={mask(QUANTITY_FORMAT.format(selected.quantity))} />
                    <Metric label="Portfolio weight" value={mask(weight == null ? 'Unavailable' : `${weight.toFixed(1)}%`)} />
                  </dl>
                  {weight == null && <p className="rd-footnote">Portfolio weight needs complete prices in one currency.</p>}
                  {awaitingNav && <p className="rd-footnote">These figures use the NAV from your import until the next scheduled NAV update, so the chart can show a newer one.</p>}
                </section>
              </div>
              <div className="rd-side">
                <div className="rd-section"><ResearchWatchRules controller={monitor} position={selected} /></div>
                <section className="rd-section" aria-labelledby="rd-review-title">
                  <div className="rd-section-head"><h3 id="rd-review-title">Review checklist</h3>{!hide && <button type="button" className="btn btn--ghost btn--small" onClick={() => showTab('sources', true)}>All sources</button>}</div>
                  <ol className="rd-review-guide">{questions.map((question) => {
                    const link = links.find((item) => item.label === question.source)
                    return <li key={question.id}>{link
                      ? <a className="rd-review-link" href={link.url} target="_blank" rel="noreferrer"><span>{question.text}<span className="sr-only"> (opens a new tab)</span></span><ActionIcon name="external" /></a>
                      : <span className="rd-review-link">{question.text}</span>}</li>
                  })}</ol>
                </section>
              </div>
            </div>}
            {navigation.tab === 'sources' && <section className="rd-section" aria-labelledby="rd-sources-title">
              <h3 id="rd-sources-title">Read at the source</h3>
              <p className="rd-section-lede">{hide ? 'Show values to open sources for this holding.' : isFund ? 'Check that the scheme, plan and option match your holding.' : 'Check the listing and reporting period before using a figure.'}{!hide && selected.isin && <> Your holding’s ISIN is <strong>{selected.isin}</strong>.</>}</p>
              <SourceList links={links} hidden={hide} />
              {!hide && <p className="rd-footnote">Opening a source shares the investment’s name or symbol with that site. Search results are not checked by Finverse.</p>}
            </section>}
          </div>
          {onGoTo && <footer className="rd-dossier-foot">
            <button type="button" onClick={() => onGoTo('holdings', selected)}><ActionIcon name="activity" /><span>Related news</span><Chevron /></button>
            <button type="button" onClick={() => onGoTo('insights')}><ActionIcon name="insights" /><span>Portfolio insights</span><Chevron /></button>
          </footer>}
        </>}
      </article>}
    </div>
  </div>
}

function Metric({ label, value, detail, movement = '' }: { label: string; value: string; detail?: string; movement?: string }) {
  return <div><dt>{label}</dt><dd className={movement}>{value}{detail && <small> {detail}</small>}</dd></div>
}
function Avatar({ position, mode, hidden }: { position: Position; mode: Mode; hidden: boolean }) {
  return <span className="rd-avatar" aria-hidden="true">{hidden ? <ActionIcon name="holdings" /> : <img src={monogramTile(position.type === 'mutual-fund' ? position.amc || position.name : position.ticker, position.type === 'etf' ? 'ETF' : undefined, mode === 'light' ? 'light' : 'dark')} alt="" />}</span>
}
function SourceList({ links, hidden }: { links: ResearchLink[]; hidden: boolean }) {
  if (hidden) return <HiddenValuesState />
  return <div className="rd-sources">{links.map((link) => <a href={link.url} target="_blank" rel="noreferrer" className="rd-source" key={link.label}>
    <span className="rd-source-icon" aria-hidden="true"><ResearchSourceIcon label={link.label} /></span>
    <span><strong>{link.label}</strong><span>{link.description}</span><span className="sr-only">(opens a new tab)</span></span>
    <ActionIcon name="external" />
  </a>)}</div>
}
function SearchIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg> }
function Chevron() { return <svg className="rd-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg> }
