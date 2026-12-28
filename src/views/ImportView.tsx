import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react'
import { IMPORT_SOURCES } from '../importSources'
import { MAX_IMPORT_FILES } from '../importLimits'
import { useStore, type ImportPreview } from '../useStore'
import { planStatementImport, type StatementImportOptions } from '../accountStatements'
import { investmentWorkspace } from '../investmentWorkspace'
import { compareStatements } from '../statementChanges'
import { formatCurrency } from '../valuation'
import { privateValue, visibleQuotes } from '../privacy'
import type { Folio, Position } from '../types'
import { ActionIcon } from './ActionIcon'
import { StatementChanges } from './StatementChanges'
import folderIcon from '../assets/imports/folder.svg'
import './importView.css'

interface ImportViewProps {
  titleId?: string
  targetAccountId?: string
  onClose?: () => void
  onImported?: () => void
}

const QUANTITY_FORMATTER = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 })
const VISIBLE_HOLDINGS = 5
/** Hiding a single row saves nothing, so short lists are shown whole. */
const COLLAPSE_FROM = VISIBLE_HOLDINGS + 2
const VISIBLE_REMOVALS = 4
/** Phone file pickers can grey out a download that is matched by its extension alone. */
const ACCEPTED_FILES = '.xlsx,.xls,.csv,text/csv,text/comma-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** The saved review stays in place while the dialog slides away, then the picker is ready for next time. */
const RESET_DELAY = 500

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`
const statementId = (folio: Folio | undefined) => folio && (folio.statement?.id ?? `legacy:${folio.id}`)
const importedValue = (position: Position) => position.lastPrice === null ? null : position.quantity * position.lastPrice

export function ImportView({ titleId, targetAccountId, onClose, onImported }: ImportViewProps) {
  const { previewFile, commitImport, commitImports, folios: savedFolios, settings, liveQuotes } = useStore()
  const [error, setError] = useState<string | null>(null)
  // Kept apart from other errors, so editing the review never hides that a file was left out.
  const [fileError, setFileError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [readingName, setReadingName] = useState<string | null>(null)
  // Accounts as they were when saving began, so the review does not change under the closing dialog.
  const [savingFrom, setSavingFrom] = useState<Folio[] | null>(null)
  const [previews, setPreviews] = useState<ImportPreview[]>([])
  const [operation, setOperation] = useState<StatementImportOptions['operation']>('add')
  const [accountId, setAccountId] = useState('')
  const [expectedStatementId, setExpectedStatementId] = useState<string>()
  const accountAlias = useRef('')
  const [statementDate, setStatementDate] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const busyRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const resetTimer = useRef<number>(undefined)
  const id = useId()
  const headingId = titleId ?? `${id}-title`
  const instructionsId = `${id}-instructions`

  const folios = savingFrom ?? savedFolios
  const saving = savingFrom !== null
  const reading = readingName !== null
  const reviewing = previews.length > 0
  const targetAccount = folios.find((folio) => folio.id === targetAccountId)

  // Each step replaces the other, so start it at the top with its heading focused.
  const shownStep = useRef(reviewing)
  useEffect(() => {
    if (shownStep.current === reviewing) return
    shownStep.current = reviewing
    const dialog = titleRef.current?.closest('dialog')
    if (dialog) dialog.scrollTop = 0
    if (!dialog || dialog.open) titleRef.current?.focus({ preventScroll: true })
  }, [reviewing])
  useEffect(() => () => window.clearTimeout(resetTimer.current), [])

  function selectAccount(folio: Folio | undefined) {
    setAccountId(folio?.id ?? '')
    setExpectedStatementId(statementId(folio))
    setConfirmed(false)
    setError(null)
  }

  function selectOperation(next: StatementImportOptions['operation']) {
    setOperation(next)
    selectAccount(next === 'replace' ? targetAccount ?? (folios.length === 1 ? folios[0] : undefined) : undefined)
  }

  function backToFiles() {
    setPreviews([])
    setError(null)
    setFileError(null)
  }

  async function handleFiles(selectedFiles: FileList | readonly File[] | null | undefined) {
    const files = Array.from(selectedFiles ?? [])
    if (files.length === 0 || busyRef.current) return
    setPreviews([])
    setFileError(null)
    selectOperation(targetAccount ? 'replace' : 'add')
    setStatementDate('')
    setShowAll(false)
    accountAlias.current = ''
    const limitError = targetAccount && files.length > 1 ? 'Choose one file to update this account.'
      : files.length > MAX_IMPORT_FILES ? `Choose ${MAX_IMPORT_FILES} or fewer files at once.` : null
    if (limitError) {
      setError(limitError)
      if (inputRef.current) inputRef.current.value = ''
      return
    }
    busyRef.current = true
    const parsed: ImportPreview[] = []
    const failures: string[] = []
    try {
      // Keep peak memory bounded when several 10 MB spreadsheets are selected.
      for (const file of files) {
        setReadingName(file.name)
        try {
          parsed.push(await previewFile(file))
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : 'Could not read file.'
          failures.push(`${file.name}: ${message}`)
        }
      }
      setPreviews(parsed)
      if (failures.length > 0) setFileError(failures.join(' '))
    } finally {
      busyRef.current = false
      setReadingName(null)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const rejectedCount = previews.reduce((total, preview) => total + preview.rejectedCount, 0)
  const duplicateCount = previews.reduce((total, preview) => total + preview.duplicateCount, 0)
  const unmatchedCount = previews.reduce((total, preview) => total + preview.unmatchedCount, 0)
  const replacing = operation === 'replace'
  const target = replacing ? folios.find((folio) => folio.id === accountId) : undefined

  const review = useMemo(() => {
    if (previews.length === 0) return null
    try {
      let nextFolios = folios
      for (const preview of previews) {
        // Changes are shown before they are confirmed. Saving below still requires the confirmation.
        nextFolios = planStatementImport(nextFolios, {
          preview, operation, accountId: replacing ? accountId : undefined, statementDate: statementDate || null,
          complete: replacing, expectedStatementId, allowUndatedReplacement: replacing,
        }).nextFolios
      }
      return { nextFolios, error: null }
    } catch (cause) {
      return { nextFolios: folios, error: cause instanceof Error && cause.message ? cause.message : 'This statement cannot be imported.' }
    }
  }, [previews, folios, operation, replacing, accountId, statementDate, expectedStatementId])
  const fileSnapshot = useMemo(() => investmentWorkspace.readSnapshot({
    folios: previews.map((preview) => ({ id: preview.id, name: preview.fileName, importedAt: preview.createdAt, positions: preview.positions })), quotes: {},
  }), [previews])
  // Counted like the total above, with duplicate rows combined.
  const fileCounts = useMemo(() => new Map(previews.map((preview) => [preview.id, investmentWorkspace.readSnapshot({
    folios: [{ id: preview.id, name: preview.fileName, importedAt: preview.createdAt, positions: preview.positions }], quotes: {},
  }).positions.length])), [previews])
  const holdings = useMemo(() => [...fileSnapshot.positions].sort((left, right) => (importedValue(right) ?? -1) - (importedValue(left) ?? -1)), [fileSnapshot])
  const resultingSnapshot = useMemo(() => review && !review.error && folios.length > 0
    ? investmentWorkspace.readSnapshot({ folios: review.nextFolios, quotes: visibleQuotes(settings?.allowExternalData ?? false, liveQuotes ?? {}) })
    : null, [review, folios, settings?.allowExternalData, liveQuotes])

  // The planned holdings, not the file's own rows: a fund matched earlier keeps its scheme and is not a new holding.
  const updatedPositions = target && review && !review.error ? review.nextFolios.find((folio) => folio.id === target.id)?.positions : undefined
  const changes = useMemo(() => {
    if (!target || !updatedPositions) return null
    const all = compareStatements(target.positions, updatedPositions).changes
    const added = all.filter((change) => change.kind === 'added').length
    const removed = all.flatMap((change) => change.kind === 'removed' && change.before ? [change.before.label] : [])
    return { added, removed, changed: all.length - added - removed.length }
  }, [target, updatedPositions])
  const hideValues = settings?.hideValues ?? false
  const mask = (text: string) => privateValue(text, hideValues)
  const errorDetails = (message: string) => hideValues ? 'Import needs attention. Turn off Hide portfolio values to review the details.' : message
  const money = (amount: number) => privateValue(formatCurrency(amount), hideValues)
  const holdingValue = (position: Position) => {
    const value = importedValue(position)
    if (value === null) return 'No price'
    const currency = position.reportedCurrency || position.currency
    return currency && currency !== 'INR' ? mask(`${QUANTITY_FORMATTER.format(value)} ${currency}`) : money(value)
  }
  const shownError = [fileError, error].filter(Boolean).join(' ')
  const needsAccount = replacing && !target
  const canSave = !!review && !review.error && !needsAccount && (!replacing || confirmed)

  async function confirmImport() {
    if (busyRef.current || !canSave) return
    busyRef.current = true
    setSavingFrom(folios)
    setError(null)
    try {
      const options: StatementImportOptions = {
        operation, accountId: replacing ? accountId : undefined,
        statementDate: statementDate || null, complete: replacing && confirmed,
        expectedStatementId: replacing ? expectedStatementId : undefined,
        allowUndatedReplacement: replacing && confirmed,
        accountAlias: !replacing && previews.length === 1 ? accountAlias.current.trim() || undefined : undefined,
      }
      const saved = previews.length === 1 ? await commitImport(previews[0], options) : await commitImports(previews, options)
      if (saved !== true) throw new Error('The import could not be saved. Your review is still here. Try again after resolving the workspace error.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The import could not be saved. Your review is still here.')
      setSavingFrom(null)
      busyRef.current = false
      return
    }
    onImported?.()
    resetTimer.current = window.setTimeout(() => {
      setPreviews([])
      setFileError(null)
      setSavingFrom(null)
      busyRef.current = false
    }, RESET_DELAY)
  }

  const dropHandlers = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); if (!reviewing && !reading) setDragOver(true) },
    onDragLeave: (event: DragEvent<HTMLElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false) },
    onDrop: (event: DragEvent) => { event.preventDefault(); setDragOver(false); if (!reviewing) void handleFiles(event.dataTransfer.files) },
  }
  const dateField = <label className="statement-field">Statement date, optional
    <input className="input" type="date" value={statementDate} onChange={(event) => { setStatementDate(event.target.value); setError(null) }} />
  </label>
  const collapsible = holdings.length >= COLLAPSE_FROM
  const changeSummary = changes && ([[changes.added, 'new'], [changes.removed.length, 'removed'], [changes.changed, 'changed']] as const)
    .filter(([amount]) => amount > 0).map(([amount, label]) => `${amount} ${label}`).join(' · ')
  const hiddenRemovals = (changes?.removed.length ?? 0) - VISIBLE_REMOVALS
  const title = targetAccount ? `Update ${mask(targetAccount.name)}` : reviewing ? 'Review holdings' : 'Import portfolio'
  const fileLabel = previews.length === 1 ? mask(previews[0].fileName) : `${previews.length} files`

  return (
    <div className="import-flow" {...dropHandlers}>
      <div className="portfolio-import-head">
        {reviewing && <button className="import-back" type="button" disabled={saving} onClick={backToFiles} aria-label="Back to file choice"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 4-6 6 6 6" /></svg></button>}
        <h2 id={headingId} ref={titleRef} tabIndex={-1}>{title}</h2>
        {onClose && <button className="btn-remove" type="button" onClick={onClose} aria-label="Close portfolio import" autoFocus>×</button>}
      </div>
      <p className="sr-only" aria-live="polite">
        {saving ? 'Saving import.' : reading ? 'Reading files.' : reviewing ? `${count(holdings.length, 'holding')} ready for review.` : ''}
      </p>

      {!reviewing && <>
        <input
          ref={inputRef}
          className="sr-only"
          type="file"
          accept={ACCEPTED_FILES}
          multiple={!targetAccount}
          tabIndex={-1}
          aria-label="Choose holdings files"
          aria-describedby={instructionsId}
          disabled={reading}
          onChange={(event) => void handleFiles(event.target.files)}
        />
        <div className="import-choose">
        {shownError && <p className="hint down" role="alert">{errorDetails(shownError)}</p>}
        <button
          type="button"
          className={`import-drop${dragOver ? ' import-drop--over' : ''}`}
          disabled={reading}
          aria-busy={reading}
          aria-describedby={instructionsId}
          onClick={() => inputRef.current?.click()}
        >
          <img src={folderIcon} alt="" width={44} height={44} />
          <span className="btn btn--primary">{reading ? 'Reading…' : targetAccount ? 'Choose file' : 'Choose files'}</span>
          <span id={instructionsId} className="import-drop-hint">
            {reading ? mask(readingName) : <><span className="import-drop-pointer">or drop {targetAccount ? 'it' : 'them'} here · </span>Excel or CSV, up to 10 MB</>}
          </span>
        </button>
        </div>
        <div className="import-brokers">
          <h3>Get your holdings file</h3>
          <ul>
            {IMPORT_SOURCES.map((source) => <li key={source.id}>
              <a href={source.url} target="_blank" rel="noopener noreferrer"><img src={source.icon} alt="" width={24} height={24} />{source.name}</a>
            </li>)}
          </ul>
        </div>
        <p className="import-privacy"><ActionIcon name="privacy" />Finverse never asks for your broker login.</p>
      </>}

      {reviewing && <section className="import-review" aria-labelledby={headingId}>
        <div className="import-summary">
          <strong>{money(fileSnapshot.currentValue)}</strong>
          <span>{count(holdings.length, 'holding')} · {money(fileSnapshot.invested)} invested</span>
          {replacing && <span className="import-summary-file">{fileLabel}</span>}
        </div>

        {!targetAccount && folios.length > 0 && previews.length === 1 && <div className="seg import-operation" role="group" aria-label="Where to save">
          <button type="button" aria-pressed={!replacing} disabled={saving} onClick={() => selectOperation('add')}>New account</button>
          <button type="button" aria-pressed={replacing} disabled={saving} onClick={() => selectOperation('replace')}>Update existing</button>
        </div>}

        {replacing && <fieldset className="import-fields" disabled={saving}>
          <legend className="sr-only">Account to update</legend>
          <div className="import-field-row">
            {!targetAccount && <label className="statement-field">Account
              <select className="select" value={accountId} onChange={(event) => selectAccount(folios.find((folio) => folio.id === event.target.value))}>
                <option value="">Choose an account</option>
                {folios.map((folio) => <option key={folio.id} value={folio.id}>{mask(folio.name)}</option>)}
              </select>
            </label>}
            {dateField}
          </div>
          {changes && changes.removed.length > 0 && <div className="import-removals">
            <ActionIcon name="warning" />
            <p><strong>{count(changes.removed.length, 'holding')} will be removed</strong>
            {!hideValues && <span>{changes.removed.slice(0, VISIBLE_REMOVALS).join(', ')}{hiddenRemovals > 0 ? ` and ${hiddenRemovals} more` : ''}</span>}</p>
          </div>}
          {target && updatedPositions && <StatementChanges before={target.positions} after={updatedPositions} beforeDate={target.statement?.statementDate} afterDate={statementDate || null} hideValues={hideValues} summary="What changes" detail={changeSummary || undefined} />}
        </fieldset>}

        {rejectedCount > 0 && <div className="import-rejected" role="alert">
          <p className="hint down">{count(rejectedCount, 'row')} could not be read and will be left out.</p>
          <details><summary>See why</summary>
            <ul>{previews.flatMap((preview) => preview.issues.map((issue, index) => <li className="hint" key={`${preview.id}-${index}`}>{mask(preview.fileName)} · {hideValues ? 'Row details hidden' : `${issue.sheet}, row ${issue.row}, ${issue.field}: ${issue.message}`}</li>))}</ul>
            {rejectedCount > previews.reduce((total, preview) => total + preview.issues.length, 0) && <p className="hint">Only the first errors in each file are listed.</p>}
          </details>
        </div>}

        {previews.length > 1 && <>
          <p className="hint">Each file becomes its own account.</p>
          <ul className="import-holdings" aria-label="Accounts to add">
            {previews.map((preview) => <li key={preview.id}><strong>{mask(preview.fileName)}</strong><span className="import-holding-value">{count(fileCounts.get(preview.id) ?? 0, 'holding')}</span></li>)}
          </ul>
        </>}

        {!changes && holdings.length > 0 && <div>
          <ul className="import-holdings" aria-label="Holdings in this import">
            {(showAll || !collapsible ? holdings : holdings.slice(0, VISIBLE_HOLDINGS)).map((position, index) => <li key={`${position.id}-${index}`}>
              <strong>{mask(position.type === 'mutual-fund' ? position.name || position.ticker : position.ticker)}</strong>
              <span className="import-holding-quantity">{mask(QUANTITY_FORMATTER.format(position.quantity))} {position.type === 'mutual-fund' ? 'units' : 'qty'}</span>
              <span className="import-holding-value">{holdingValue(position)}</span>
            </li>)}
          </ul>
          {collapsible && <button type="button" className="btn btn--ghost btn--small import-show-all" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${holdings.length}`}</button>}
        </div>}

        {(duplicateCount > 0 || unmatchedCount > 0 || fileSnapshot.unpricedCount > 0) && <ul className="import-notes">
          {duplicateCount > 0 && <li>{count(duplicateCount, 'duplicate row')} combined.</li>}
          {unmatchedCount > 0 && <li>{count(unmatchedCount, 'holding')} could not be matched. You can fix {unmatchedCount === 1 ? 'it' : 'them'} after adding.</li>}
          {fileSnapshot.unpricedCount > 0 && <li>{count(fileSnapshot.unpricedCount, 'holding')} without a usable INR price {fileSnapshot.unpricedCount === 1 ? 'is' : 'are'} not in the value above.</li>}
        </ul>}

        {!replacing && <details className="import-options">
          <summary>{previews.length === 1 ? 'Name and date' : 'Statement date'}<span>{previews.length === 1 ? fileLabel : 'Optional'}</span><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg></summary>
          <fieldset className="import-fields" disabled={saving}>
            <legend className="sr-only">Account details</legend>
            <div className="import-field-row">
              {previews.length === 1 && <label className="statement-field">Account name
                <input key={hideValues ? 'hidden' : 'visible'} className="input" maxLength={200} placeholder={hideValues ? 'Name hidden' : previews[0].fileName} defaultValue={hideValues ? '' : accountAlias.current} disabled={hideValues} onChange={(event) => { accountAlias.current = event.target.value; setError(null) }} />
              </label>}
              {dateField}
            </div>
            {previews.length > 1 && <p className="hint">This date applies to every file.</p>}
          </fieldset>
        </details>}

        {resultingSnapshot && !needsAccount && <p className="import-result">Portfolio after import<strong>{money(resultingSnapshot.currentValue)}</strong><span>{count(resultingSnapshot.positions.length, 'holding')}</span>{resultingSnapshot.unpricedCount > 0 && <small>{count(resultingSnapshot.unpricedCount, 'holding')} without a price not included</small>}</p>}
        <div className="import-footer">
          {!needsAccount && review?.error && <p className="hint down" role="alert">{errorDetails(review.error)}</p>}
          {shownError && <p className="hint down" role="alert">{errorDetails(shownError)}</p>}
          {target && !review?.error && <label className="import-confirm">
            <input type="checkbox" checked={confirmed} disabled={saving} onChange={(event) => { setConfirmed(event.target.checked); setError(null) }} />
            <span>This is my latest full statement.{changes && changes.removed.length > 0 ? ` Remove the ${count(changes.removed.length, 'holding')} not in it.` : ''}</span>
          </label>}
          <div className="import-footer-actions">
            <button type="button" className="btn btn--secondary import-footer-back" disabled={saving} onClick={backToFiles}>Back</button>
            <button type="button" className="btn btn--primary" disabled={saving || !canSave} onClick={() => void confirmImport()}>{saving ? 'Saving…' : replacing ? 'Update account' : previews.length === 1 ? `Add ${count(holdings.length, 'holding')}` : `Add ${previews.length} accounts`}</button>
          </div>
        </div>
      </section>}
    </div>
  )
}
