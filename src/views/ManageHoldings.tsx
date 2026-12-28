import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useStore } from '../useStore'
import { ActionIcon } from './ActionIcon'
import { RemoveFolioButton } from './RemoveFolioButton'
import { UndoImportButton } from './UndoImportButton'
import { WorkspaceRestore } from './WorkspaceRestore'
import { SipSettings } from './SipSettings'
import { ImportHealthIndicator } from './ImportHealthIndicator'
import { needsInstrumentReview } from '../instruments'
import { privateValue } from '../privacy'
import { canConfirmFolioUnchanged } from '../importFreshness'
import { useMediaQuery } from '../useMediaQuery'
import { useFolioReviewTime } from '../useFolioReviewTime'
import { InstrumentReview } from './InstrumentReview'
import { dateFormatter } from '../formatters'
import { StatementChanges } from './StatementChanges'
import { DataHealthGuide } from './DataHealthGuide'

const statementDate = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' })
function displayDate(value: number | string): string {
  const date = new Date(typeof value === 'string' ? `${value}T00:00:00` : value)
  return Number.isFinite(date.getTime()) ? statementDate.format(date) : 'Not available'
}

function positionMarkerHelp(help: HTMLDetailsElement) {
  const popover = help.querySelector<HTMLElement>('.data-marker-help-popover')
  if (!popover || !help.open) return
  const anchor = help.getBoundingClientRect()
  const topEdge = window.innerWidth <= 768 ? Math.max(12, document.querySelector('.sidebar')?.getBoundingClientRect().bottom ?? 12) : 12
  popover.style.maxHeight = `${Math.max(120, window.innerHeight - topEdge - 12)}px`
  const height = popover.getBoundingClientRect().height
  const below = anchor.bottom + 4
  const above = anchor.top - height - 4
  const top = below + height <= window.innerHeight - 12 ? below : above >= topEdge ? above
    : Math.max(topEdge, window.innerHeight - height - 12)
  popover.style.top = `${top - anchor.top}px`
}

export function ManageHoldings({ onRequestImport, reviewOpen, onReviewListings }: { onRequestImport: (accountId?: string) => void; reviewOpen: boolean; onReviewListings: () => void }) {
  const { folios, positions, settings, exportPortfolio, undoLastImport, undoImportFolioId, removeFolio, confirmFolioUnchanged, workspaceReadOnly } = useStore()
  const hideValues = settings.hideValues
  const hasPositions = positions.length > 0
  const now = useFolioReviewTime()
  const latestImport = Math.max(...folios.map((folio) => folio.importedAt))
  const oldestFolio = folios.reduce<typeof folios[number] | undefined>((oldest, folio) => !oldest || Math.max(folio.importedAt, folio.reviewedAt ?? 0) < Math.max(oldest.importedAt, oldest.reviewedAt ?? 0) ? folio : oldest, undefined)
  const listingCount = positions.filter((position) => position.type !== 'mutual-fund').length
  const pendingListings = positions.filter(needsInstrumentReview).length
  const phone = useMediaQuery('(max-width: 768px)')
  const sectionRef = useRef<HTMLElement>(null)
  const markerCloseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const busyRef = useRef(false)
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [reviewedId, setReviewedId] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState('')
  const [actionsOpen, setActionsOpen] = useState(false)
  const actionsId = useId()
  const actionsTriggerRef = useRef<HTMLButtonElement>(null)
  const [restoreActionsTarget, setRestoreActionsTarget] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return
      const path = event.composedPath()
      // SIP settings remain expanded until their own summary is closed.
      sectionRef.current?.querySelectorAll<HTMLDetailsElement>('.import-source-files[open], .import-file[open], .fund-review[open]:not(.sip-schemes), .data-marker-help[open]').forEach((details) => {
        const box = details.matches('.data-marker-help') ? details : details.closest('.imported-portfolio') ?? details
        // An inside action can replace its clicked control before this handler runs.
        if (!path.includes(box)) details.open = false
      })
    }
    document.addEventListener('click', dismiss)
    const reposition = () => {
      const help = sectionRef.current?.querySelector<HTMLDetailsElement>('.data-marker-help[open]')
      if (help) positionMarkerHelp(help)
    }
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      clearTimeout(markerCloseTimer.current)
      document.removeEventListener('click', dismiss)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [])

  useEffect(() => {
    if (window.location.hash !== '#manage-holdings') return
    sectionRef.current?.scrollIntoView?.({ block: 'start' })
    sectionRef.current?.focus({ preventScroll: true })
  }, [])

  async function confirmUnchanged(id: string) {
    if (busyRef.current) return
    busyRef.current = true
    setReviewingId(id)
    setReviewedId(null)
    setReviewError('')
    try { await confirmFolioUnchanged(id); setReviewedId(id) }
    catch (cause) { setReviewError(cause instanceof Error ? cause.message : 'The folio review could not be saved. Try again.') }
    finally { busyRef.current = false; setReviewingId(null) }
  }

  const undoImport = undoImportFolioId && <UndoImportButton tile={phone} targetId={undoImportFolioId} targetName={privateValue(folios.find((folio) => folio.id === undoImportFolioId)?.name ?? '', hideValues)} onConfirm={undoLastImport} />

  const folioActions = (folio: typeof folios[number]) => <>
    <div className="folio-review-actions">
      <button type="button" className="btn btn--secondary btn--small" aria-haspopup="dialog" disabled={workspaceReadOnly || reviewingId !== null} aria-label={phone ? 'Update folio' : undefined} onClick={() => onRequestImport(folio.id)}>{phone ? 'Update' : 'Update folio'}</button>
      {canConfirmFolioUnchanged(folio, now) && <button type="button" className="btn btn--secondary btn--small folio-unchanged" disabled={workspaceReadOnly || reviewingId !== null} onClick={() => void confirmUnchanged(folio.id)}><ActionIcon name="review" />{reviewingId === folio.id ? 'Saving…' : phone ? 'No changes' : 'Holdings unchanged'}</button>}
      <RemoveFolioButton folio={{ id: folio.id, name: privateValue(folio.name, hideValues) }} onConfirm={removeFolio} />
    </div>
    {reviewedId === folio.id && <span className="hint" role="status">Marked fresh</span>}
  </>

  return <section ref={sectionRef} id="manage-holdings" tabIndex={-1} className="panel holdings-manage" aria-label="Manage holdings">
    <div className="panel-head">
      <h2 className="panel-title"><ActionIcon name="holdings" />Manage holdings</h2>
    </div>
    {phone ? <div className="manage-tiles">
      <button className="manage-tile manage-tile--primary" type="button" aria-haspopup="dialog" onClick={() => onRequestImport()}><ActionIcon name="import" />Import</button>
      {hasPositions && <button className="manage-tile" type="button" title="Download all holdings as a CSV file." onClick={() => void exportPortfolio('csv')}><ActionIcon name="export" />Export</button>}
      <button className="manage-tile" type="button" title="Download a complete workspace backup as an Excel file." onClick={() => void exportPortfolio('backup')}><ActionIcon name="backup" />Back up</button>
      <div className="manage-restore-actions" ref={setRestoreActionsTarget} />
      {undoImport}
    </div> : <div className="manage-actions" onKeyDown={(event) => {
      if (event.key !== 'Escape' || !actionsOpen) return
      setActionsOpen(false)
      actionsTriggerRef.current?.focus()
    }}>
      <div className="manage-import-control">
      <button className="btn btn--import" type="button" aria-haspopup="dialog" title="Choose a broker or local file to add or update holdings." onClick={() => onRequestImport()}><ActionIcon name="import" />Import holdings</button>
      <button ref={actionsTriggerRef} className="btn btn--import manage-actions-toggle" type="button" aria-label="More holdings actions" aria-expanded={actionsOpen} aria-controls={actionsId} onClick={() => setActionsOpen(!actionsOpen)}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m8 6 4 4-4 4" /></svg></button>
      </div>
      <div id={actionsId} className="manage-actions-reveal" data-open={actionsOpen} aria-hidden={!actionsOpen} inert={!actionsOpen}>
      <div className="manage-actions-clip"><div className="manage-actions-list">
      {hasPositions && <button className="btn btn--secondary btn--small" type="button" title="Download all holdings as a CSV file." onClick={() => void exportPortfolio('csv')}>Export CSV</button>}
      <button className="btn btn--secondary btn--small" type="button" title="Download a complete workspace backup as an Excel file." onClick={() => void exportPortfolio('backup')}>Download backup</button>
      {undoImport}
      <div className="manage-restore-actions" ref={setRestoreActionsTarget} />
      </div></div></div>
    </div>}
    <WorkspaceRestore actionsTarget={restoreActionsTarget} tile={phone} />
    {folios.length > 0 && <div className={`imported-statements imported-portfolio${phone ? ' imported-portfolio--phone' : ''}`}>
      {phone ? <>
        <h3 className="portfolio-facts-title">Imported portfolio</h3>
        {!hideValues && folios.length > 1 && <p className="portfolio-facts-total">{positions.length} holdings from {folios.length} files</p>}
      </> : <div className="imported-portfolio-head">
        <ActionIcon name="holdings" />
        <div className="imported-portfolio-copy"><h3>Imported portfolio</h3>
          <span>{hideValues ? 'Import details hidden' : <><strong>{positions.length}</strong> holding{positions.length === 1 ? '' : 's'}</>}</span>
        </div>
        {!hideValues && <p className="imported-portfolio-date">Last imported <span>{displayDate(latestImport)}</span></p>}
        {!hideValues && oldestFolio && <ImportHealthIndicator importedAt={oldestFolio.importedAt} reviewedAt={oldestFolio.reviewedAt} showLabel />}
      </div>}
      <details className="data-marker-help import-data-help" onToggle={(event) => positionMarkerHelp(event.currentTarget)} onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse') return
        clearTimeout(markerCloseTimer.current)
        event.currentTarget.open = true
      }} onPointerLeave={(event) => {
        if (event.pointerType !== 'mouse') return
        const help = event.currentTarget
        markerCloseTimer.current = setTimeout(() => {
          if (!help.contains(document.activeElement)) help.open = false
        }, 120)
      }} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
      }} onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.currentTarget.open = false
        event.currentTarget.querySelector('summary')?.focus()
      }}>
        <summary aria-label="Explain price data markers">i</summary>
        <div className="data-marker-help-popover" role="note">
          <DataHealthGuide />
        </div>
      </details>
      {phone ? <ul className="import-files" aria-label="Imported files">{folios.map((folio) => <li key={folio.id}><details className="import-file">
        <summary>
          <span className="import-file-name">{privateValue(folio.name, hideValues)}</span>
          {hideValues ? <span className="import-file-status">Import details hidden</span> : <>
            <span className="import-file-count">{folio.positions.length} holding{folio.positions.length === 1 ? '' : 's'}</span>
            <span className="import-file-status"><ImportHealthIndicator importedAt={folio.importedAt} reviewedAt={folio.reviewedAt} showLabel /></span>
            <span className="import-file-date">{displayDate(folio.importedAt)}</span>
          </>}
          <ChevronDown aria-hidden="true" />
        </summary>
        <div className="import-file-body">
          {!hideValues && (folio.statement?.statementDate || folio.reviewedAt != null) && <dl className="folio-facts">
            {folio.statement?.statementDate && <div><dt>Statement</dt><dd>{displayDate(folio.statement.statementDate)}</dd></div>}
            {folio.reviewedAt != null && <div><dt>Reviewed</dt><dd>{displayDate(folio.reviewedAt)}</dd></div>}
          </dl>}
          {folioActions(folio)}
        </div>
      </details></li>)}</ul> : <details className="import-source-files">
        <summary><span>Source files{!hideValues && <span className="import-source-count"><span aria-hidden="true"> (×{folios.length})</span><span className="sr-only">, {folios.length} file{folios.length === 1 ? '' : 's'}</span></span>}</span><span className="import-source-action">Manage imports</span><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg></summary>
      <div className="folio-list">{folios.map((folio) => <div className="folio-row" key={folio.id}>
      <span className="folio-document" aria-hidden="true"><ActionIcon name="sources" /></span>
      <div className="folio-copy">
        <div className="folio-title"><span className="sym">{privateValue(folio.name, hideValues)}</span>{!hideValues && <ImportHealthIndicator importedAt={folio.importedAt} reviewedAt={folio.reviewedAt} showLabel />}</div>
        {hideValues ? <span className="hint">Import details hidden</span> : <dl className="folio-facts">
          <div><dt>Holdings</dt><dd>{folio.positions.length}</dd></div>
          {folio.statement?.statementDate && <div><dt>Statement</dt><dd>{displayDate(folio.statement.statementDate)}</dd></div>}
          <div><dt>Imported</dt><dd>{displayDate(folio.importedAt)}</dd></div>
          {folio.reviewedAt != null && <div><dt>Reviewed</dt><dd>{displayDate(folio.reviewedAt)}</dd></div>}
        </dl>}
        {folioActions(folio)}
      </div>
    </div>)}</div></details>}
      {folios.filter((folio) => folio.previousRevision).map((folio) => <StatementChanges key={`${folio.id}:${folio.importedAt}`} folio={folio} before={folio.previousRevision!.positions} after={folio.positions} beforeDate={folio.previousRevision!.statement.statementDate} afterDate={folio.statement?.statementDate} hideValues={hideValues} />)}
    </div>}
    {listingCount > 0 && <div className={`listing-review${phone ? ' listing-review--phone' : ''}${!hideValues && pendingListings > 0 ? ' listing-review--pending' : ''}`}>
      <button id="listing-review-trigger" type="button" className={phone ? 'portfolio-fact' : 'listing-review-trigger'} aria-expanded={reviewOpen} aria-controls="instrument-review-content" onClick={onReviewListings}>
        {phone ? <>
          <span>Instrument listings</span>
          {!hideValues && <span className="portfolio-fact-value">{pendingListings > 0 ? `${pendingListings} to confirm` : 'Confirmed'}</span>}
          <ChevronDown aria-hidden="true" />
        </> : <>
        <ActionIcon name="review" />
        <span className="listing-review-copy"><strong>Instrument listings</strong><span>{hideValues ? 'Listing details are hidden.' : pendingListings > 0 ? `${pendingListings} listing${pendingListings === 1 ? ' needs' : 's need'} your confirmation.` : 'No listings need review. View or edit them here.'}</span></span>
        {!hideValues && pendingListings > 0 && !reviewOpen && <span className="listing-review-action">Review listings</span>}
        <svg className="listing-review-chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg>
        </>}
      </button>
      <div id="instrument-review-content" hidden={!reviewOpen}>
        {reviewOpen && <InstrumentReview onClose={onReviewListings} autoFocus={window.location.hash === '#instrument-review'} />}
      </div>
    </div>}
    <SipSettings />
    {reviewError && <p className="hint down" role="alert">{reviewError}</p>}
  </section>
}
