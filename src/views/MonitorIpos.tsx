import { useEffect, useId, useRef, useState } from 'react'
import { SkeletonRows } from './SkeletonRows'
import { dateFormatter, numberFormatter } from '../formatters'
import type { IpoFeed, IpoIssue } from '../ipoProtocol'
import { useIpos } from '../useIpos'
import { ActionIcon } from './ActionIcon'
import './monitorIpos.css'

type Period = 'OPEN' | 'UPCOMING' | 'RECENT'
const money = numberFormatter({ style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 })
const integer = numberFormatter({ maximumFractionDigits: 0 })
const day = dateFormatter({ day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const updated = dateFormatter({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const STATUS = { OPEN: 'Open', UPCOMING: 'Upcoming', CLOSED: 'Closed', LISTED: 'Listed', RECENT: 'Recent' }
const BOARDS = [{ value: 'ALL', label: 'All boards' }, { value: 'MAINBOARD', label: 'Mainboard' }, { value: 'SME', label: 'SME' }] as const
type BoardFilter = typeof BOARDS[number]['value']
const SORTS = [{ value: 'NEWEST', label: 'Newest' }, { value: 'OLDEST', label: 'Oldest' }] as const
type SortOrder = typeof SORTS[number]['value']
/** Independent sites that report GMP for current IPOs. Finverse links to them and shows no GMP itself. */
const GMP_SITES = [
  { name: 'InvestorGain', url: 'https://www.investorgain.com/report/ipo-gmp-live/331/' },
  { name: 'IPO Guru', url: 'https://www.ipoguru.in/live-ipo-gmp' },
  { name: 'GMP IPO Watch', url: 'https://www.gmpipowatch.in/ipo-list/all' },
]
const SEBI_ADVISORY = 'https://www.sebi.gov.in/media-and-notifications/press-releases/nov-2026/advisory-regarding-unregulated-pre-listing-premium-often-called-as-grey-market-premium-gmp-for-upcoming-initial-public-offers-ipos-_105942.html'

function IpoSelector<T extends string>({ value, onChange, label, options }: { value: T; onChange: (value: T) => void; label: string; options: readonly { value: T; label: string }[] }) {
  const id = useId()
  const control = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    control.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
    const dismiss = (event: PointerEvent) => {
      if (!control.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  const close = () => { setOpen(false); trigger.current?.focus() }
  return <div ref={control} className="mi-board-filter" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false)
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (!open) { setOpen(true); return }
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')]
    const index = options.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
    options[next]?.focus()
  }}>
    <button ref={trigger} type="button" className="mi-board-trigger" aria-label={`${label}: ${options.find((option) => option.value === value)?.label ?? ''}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
      <span>{options.find((option) => option.value === value)?.label}</span>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg>
    </button>
    {open && <div className="mi-board-menu" id={id} role="listbox" aria-label={label}>
      {options.map((option) => <button type="button" role="option" aria-selected={value === option.value} tabIndex={-1} key={option.value} onClick={() => { onChange(option.value); close() }}>
        <span>{option.label}</span>{value === option.value && <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>}
      </button>)}
    </div>}
  </div>
}

function shortDate(value: string): string { return day.format(new Date(`${value}T12:00:00+05:30`)) }

function priceBand(issue: IpoIssue): string {
  const low = issue.priceMin, high = issue.priceMax
  if (low === null && high === null) return 'Not announced'
  if (low === null || low === high) return money.format(high ?? low!)
  return high === null ? money.format(low) : `${money.format(low)}–${money.format(high)}`
}

function inPeriod(issue: IpoIssue, period: Period, recentFrom: string, today: string): boolean {
  if (period !== 'RECENT') return issue.status === period
  if (issue.status !== 'CLOSED' && issue.status !== 'LISTED') return false
  const date = issue.status === 'LISTED' ? issue.listingDate ?? issue.closeDate : issue.closeDate
  return date !== null && date >= recentFrom && date <= today
}

function issueDate(issue: IpoIssue): string | null {
  if (issue.status === 'LISTED') return issue.listingDate ?? issue.openDate
  if (issue.status === 'OPEN' || issue.status === 'CLOSED') return issue.closeDate ?? issue.openDate
  return issue.openDate
}

function sortIssues(a: IpoIssue, b: IpoIssue, order: SortOrder): number {
  const aDate = issueDate(a), bDate = issueDate(b)
  if (aDate === null && bDate !== null) return 1
  if (aDate !== null && bDate === null) return -1
  return (order === 'OLDEST' ? (aDate ?? '').localeCompare(bDate ?? '') : (bDate ?? '').localeCompare(aDate ?? '')) || a.name.localeCompare(b.name)
}

function dateContext(issue: IpoIssue): string {
  if (issue.status === 'LISTED' && issue.listingDate) return `Listed ${shortDate(issue.listingDate)}`
  if (issue.status === 'CLOSED' && issue.closeDate) return `Closed ${shortDate(issue.closeDate)}`
  if (issue.status === 'OPEN' && issue.closeDate) return `Closes ${shortDate(issue.closeDate)}`
  if (issue.openDate) return `${issue.status === 'UPCOMING' ? 'Opens' : 'Opened'} ${shortDate(issue.openDate)}`
  return 'Dates to be announced'
}

type IpoWatchActions = { watchedIds?: string[]; onWatch?: (issue: IpoIssue) => void; onUnwatch?: (id: string) => void; watchReadOnly?: boolean }

const istDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })

/** Countdown for a future stage, coloured by urgency; the short form keeps narrow timelines on one line. */
function DueIn({ date, today }: { date: string; today: string }) {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (days < 0) return null
  const urgency = days >= 3 ? 'calm' : days === 2 ? 'soon' : 'urgent'
  if (days === 0) return <span className="mi-step-due" data-urgency={urgency}> (today)</span>
  return <span className="mi-step-due" data-urgency={urgency}> <span className="mi-due-long">(in {days} {days === 1 ? 'day' : 'days'})</span><span className="mi-due-short" aria-hidden="true">({days}d)</span></span>
}

function GmpLinks() {
  return <nav className="mi-links mi-gmp-links" aria-label="Latest GMP on other sites">
    <span>Latest GMP</span>
    {GMP_SITES.map((site) => <a key={site.name} href={site.url} target="_blank" rel="noopener noreferrer">{site.name}<ActionIcon name="external" /></a>)}
  </nav>
}

function IssueDetails({ issue, id, watchedIds, onWatch, onUnwatch, watchReadOnly }: { issue: IpoIssue; id: string } & IpoWatchActions) {
  const today = istDate.format(Date.now())
  const stages = [['Opens', issue.openDate], ['Closes', issue.closeDate], ['Listing', issue.listingDate]] as const
  const hasDates = stages.some(([, date]) => date !== null)
  const minimum = issue.lotSize !== null && issue.priceMax !== null ? issue.lotSize * issue.priceMax : null
  const watching = watchedIds?.includes(issue.id)

  return <div id={id} className="mi-details" role="region" aria-label={`${issue.name} IPO details`}>
    {hasDates ? <ol className="mi-timeline" aria-label="IPO timeline">
      {stages.map(([label, date]) => <li key={label} data-done={date !== null && date < today} data-unknown={date === null}>
        <span className="mi-step-dot" aria-hidden="true" /><span className="mi-step-label">{label}{date && <DueIn date={date} today={today} />}</span><strong>{date ? shortDate(date) : issue.status === 'OPEN' || issue.status === 'UPCOMING' ? 'TBA' : 'Not reported'}</strong>
      </li>)}
    </ol> : <p className="mi-unannounced">Dates to be announced</p>}
    {issue.lotSize !== null && <dl className="mi-facts">
      {minimum !== null ? <div><dt>Min. investment</dt><dd>{money.format(minimum)}<span>[{integer.format(issue.lotSize!)} shares]</span></dd></div>
        : <div><dt>Lot size</dt><dd>{integer.format(issue.lotSize)} shares</dd></div>}
    </dl>}
    <div className="mi-detail-actions">
      {onWatch && (issue.status === 'OPEN' || issue.status === 'UPCOMING') && <div className="mi-watch-action">
        <button type="button" aria-pressed={watching} disabled={watchReadOnly || !issue.closeDate} title={issue.closeDate ? `Overview reminds you on ${shortDate(issue.closeDate)}` : undefined} onClick={() => watching ? onUnwatch?.(issue.id) : onWatch(issue)}><ActionIcon name="bell" />{watching ? 'Watching last day' : 'Watch last day'}</button>
        {!issue.closeDate && <span>Closing date not announced</span>}
      </div>}
      <nav className="mi-links" aria-label="IPO research">
        <a className="mi-issue-source" href={issue.sourceUrl} target="_blank" rel="noopener noreferrer">NSE issue page<ActionIcon name="external" /></a>
        <a href="https://www.chittorgarh.com/" target="_blank" rel="noopener noreferrer">Chittorgarh<ActionIcon name="external" /></a>
      </nav>
    </div>
    {issue.status !== 'LISTED' && <GmpLinks />}
  </div>
}

function IssueRow({ issue, expanded, onToggle, ...watchActions }: { issue: IpoIssue; expanded: boolean; onToggle: () => void } & IpoWatchActions) {
  const id = useId()
  const statusInDate = issue.status === 'CLOSED' && issue.closeDate || issue.status === 'LISTED' && issue.listingDate
  const dueDate = issue.status === 'OPEN' ? issue.closeDate : issue.status === 'UPCOMING' ? issue.openDate : null
  return <article className="mi-issue">
    <div className="mi-row" data-expanded={expanded}>
      <button className="mi-row-toggle" type="button" aria-label={`View ${issue.name} IPO details`} aria-expanded={expanded} aria-controls={expanded ? `${id}-details` : undefined} aria-describedby={`${id}-meta ${id}-price`} onClick={onToggle}>
      <span className="mi-company"><span className="mi-name">{issue.name}</span><span id={`${id}-meta`} className="mi-meta"><span>{issue.board === 'SME' ? 'SME' : 'Mainboard'}</span>{!statusInDate && <span className="mi-status" data-status={issue.status}>{STATUS[issue.status]}</span>}<span>{dateContext(issue)}{dueDate && <DueIn date={dueDate} today={istDate.format(Date.now())} />}</span></span></span>
        <svg className="mi-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      <span className="mi-price" id={`${id}-price`}><span className="mi-inline-label">Price</span><strong>{priceBand(issue)}</strong></span>
    </div>
    {expanded && <IssueDetails issue={issue} id={`${id}-details`} {...watchActions} />}
  </article>
}

function FeedContext({ feed }: { feed: IpoFeed }) {
  const notesId = useId()
  return <footer className="mi-footer">
    <details className="mi-disclaimer" aria-labelledby={notesId}>
      <summary><ActionIcon name="warning" /><h3 id={notesId}>Disclaimer</h3><svg className="mi-disclaimer-chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg></summary>
      <div className="mi-disclaimer-body">
      <p>Grey market premium (GMP) is unofficial and unregulated, so Finverse does not show it. <a href={SEBI_ADVISORY} target="_blank" rel="noopener noreferrer">SEBI advises</a> against treating it as a sign of the listing price or returns. The GMP sites linked here are independent of Finverse.</p>
      <dl className="mi-feed-facts">
        <div><dt>Source</dt><dd className="mi-source-line"><a href="https://www.nseindia.com/market-data/all-upcoming-issues-ipo" target="_blank" rel="noopener noreferrer">NSE</a> for issues, dates and prices. SME IPOs listed only on BSE are not included.</dd></div>
        <div><dt>IPO list checked</dt><dd>{feed.fetchedAt ? <time dateTime={new Date(feed.fetchedAt).toISOString()}>{updated.format(feed.fetchedAt)} IST</time> : 'Time unavailable'}</dd></div>
      </dl>
      </div>
    </details>
  </footer>
}

export function MonitorIpos({ allowed, ...watchActions }: { allowed: boolean } & IpoWatchActions) {
  const { feed, loading, error, refresh } = useIpos(allowed)
  const [period, setPeriod] = useState<Period>('OPEN')
  const [board, setBoard] = useState<BoardFilter>('ALL')
  const [sort, setSort] = useState<SortOrder>('NEWEST')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const boardIssues = (feed?.issues ?? []).filter((issue) => board === 'ALL' || issue.board === board)
  const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10)
  const recentFrom = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10)
  const compareIssues = (a: IpoIssue, b: IpoIssue) => sortIssues(a, b, period === 'UPCOMING' ? 'OLDEST' : sort)
  const filtered = boardIssues.filter((issue) => inPeriod(issue, period, recentFrom, today)).sort(compareIssues)
  const recentCount = boardIssues.filter((issue) => inPeriod(issue, 'RECENT', recentFrom, today)).length
  const displayed = showAll ? filtered : filtered.slice(0, 4)
  const changePeriod = (next: Period) => { setPeriod(next); setExpanded(null); setShowAll(false) }

  return <div className="mi-panel">
    {!allowed ? <div className="mi-message"><p>Market data is paused for this workspace.</p><button type="button" className="mp-text-button" onClick={() => window.location.reload()}>Reload workspace</button></div> : <>
      <div className="mi-filters" data-simple={period === 'UPCOMING'}><IpoSelector label="IPO board" options={BOARDS} value={board} onChange={(value) => { setBoard(value); setExpanded(null); setShowAll(false) }} />{period !== 'UPCOMING' && <IpoSelector label="Sort IPOs" options={SORTS} value={sort} onChange={(value) => { setSort(value); setExpanded(null); setShowAll(false) }} />}
        <button className="mi-refresh" type="button" onClick={refresh} disabled={loading} aria-label="Refresh IPOs" title={loading ? 'Updating IPOs' : 'Refresh IPOs'}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M16.5 7a7 7 0 0 0-12-2L2.5 7m0-4v4h4m-3 6a7 7 0 0 0 12 2l2-2m0 4v-4h-4" /></svg></button></div>
      <div className="mi-controls"><div className="mi-periods" role="group" aria-label="IPO status">
        {(['OPEN', 'UPCOMING', 'RECENT'] as const).map((value) => <button type="button" key={value} aria-pressed={period === value} onClick={() => changePeriod(value)}>{STATUS[value]}</button>)}
      </div>{period === 'RECENT' && <span className="mi-period-scope">Past 7 days</span>}</div>
      {loading && !feed && <SkeletonRows rows={3} label="Loading IPOs" className="mi-loading" />}
      {error && !feed && <div className="mi-failure" role="status"><span className="mi-failure-icon" aria-hidden="true"><ActionIcon name="warning" /></span><div><strong>IPOs are unavailable</strong><p>{error}</p></div><button type="button" className="mi-retry" onClick={refresh} disabled={loading}>Try again<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M16 7a6.5 6.5 0 0 0-11-2L3 7m0-4v4h4m-3 6a6.5 6.5 0 0 0 11 2l2-2m0 4v-4h-4" /></svg></button></div>}
      {error && !feed && <div className="mi-gmp-strip"><GmpLinks /></div>}
      {feed && <>
        {feed.stale && <p className="mi-availability" role="status">Showing saved IPOs. The latest refresh failed.</p>}
        {displayed.length > 0 ? <div className="mi-list">
          <div className="mi-columns" aria-hidden="true"><span>Company</span><span>Price band</span></div>
          {displayed.map((issue) => <IssueRow key={issue.id} issue={issue} {...watchActions} expanded={expanded === issue.id} onToggle={() => setExpanded(expanded === issue.id ? null : issue.id)} />)}
        </div> : <div className="mi-empty"><p>{period === 'OPEN' ? 'No IPOs open for bidding right now.' : period === 'UPCOMING' ? 'No upcoming issues reported for this board.' : 'No recent IPOs reported for this board.'}</p>{period !== 'RECENT' && recentCount > 0 && <button className="mi-empty-action" type="button" aria-label={`Browse ${recentCount} recent ${recentCount === 1 ? 'IPO' : 'IPOs'}`} onClick={() => changePeriod('RECENT')}><span>Browse recent</span><span className="mi-empty-count">{recentCount} {recentCount === 1 ? 'IPO' : 'IPOs'}</span><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 10h12m-5-5 5 5-5 5" /></svg></button>}</div>}
        {filtered.length > 4 && <button className="mi-more" type="button" onClick={() => { setShowAll(!showAll); setExpanded(null) }}>{showAll ? 'Show less' : `View all ${filtered.length} IPOs`}<span aria-hidden="true">{showAll ? '↑' : '↓'}</span></button>}
        <div className="mi-gmp-strip"><GmpLinks /></div>
        <FeedContext feed={feed} />
      </>}
    </>}
  </div>
}



