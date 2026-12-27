import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useStore, type InstrumentCorrection } from '../useStore'
import { BSE_PRICING_NOTICE, hasInrDenomination, hasVerifiedNsePricing, isNumericBseScripCode, needsInstrumentReview } from '../instruments'
import { loadNseInstrumentTypes, type NsePricingCandidate } from '../nsePricing'
import type { Exchange, Position } from '../types'
import { ActionIcon } from './ActionIcon'
import { HiddenValuesState } from './HiddenValuesState'
import './nseApproval.css'

const EXCHANGES: Exchange[] = ['NSE', 'BSE', 'OTHER']
interface NseApprovalMatch { position: Position; candidate: NsePricingCandidate }
interface NseApprovalPlan { matches: NseApprovalMatch[]; unmatched: Position[] }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Separates holdings that still need review from confirmed ones that simply have no exact NSE match. */
function nseResultMessage(approved: number, needReview: number, kept: number, already: number): string {
  return [
    approved ? `${plural(approved, 'NSE pricing match', 'NSE pricing matches')} approved.` : already ? `${plural(already, 'holding already uses', 'holdings already use')} NSE prices. No other matches found.` : 'No new NSE matches.',
    needReview ? `${plural(needReview, 'listing still needs', 'listings still need')} review.` : '',
    kept ? `${plural(kept, 'confirmed listing keeps', 'confirmed listings keep')} its current price source.` : '',
  ].filter(Boolean).join(' ')
}

function importedBse(position: Position): boolean {
  return position.exchange === 'BSE' || position.reportedExchange?.trim().toUpperCase() === 'BSE'
}

function listing(position: Pick<Position, 'ticker' | 'type' | 'exchange' | 'currency' | 'providerSymbol'>): string {
  const provider = position.providerSymbol || (position.exchange === 'BSE' && isNumericBseScripCode(position.ticker) ? 'Price symbol required' : 'Derived from listing')
  return `${position.ticker || 'No symbol'} · ${position.type === 'etf' ? 'ETF' : position.type === 'stock' ? 'Stock' : 'Other'} · ${position.exchange ?? 'Unresolved venue'} · ${position.currency ?? 'Unresolved currency'} · ${provider}`
}

/** One line of listing facts; statement values appear only when they differ from what is used. */
function ListingFacts({ position }: { position: Position }) {
  const verifiedNse = hasVerifiedNsePricing(position)
  const importedExchange = position.reportedExchange?.trim().toUpperCase() || position.exchange
  const statementExchange = position.reportedExchange && position.reportedExchange.trim().toUpperCase() !== position.exchange ? position.reportedExchange : ''
  const statementCurrency = position.reportedCurrency && position.reportedCurrency !== position.currency ? position.reportedCurrency : ''
  const statement = [statementExchange && !verifiedNse ? `exchange ${statementExchange}` : '', statementCurrency ? `currency ${statementCurrency}` : ''].filter(Boolean).join(', ')
  const facts = [
    position.name && position.name !== position.ticker ? position.ticker || 'No symbol' : '',
    `${position.exchange ?? 'Unresolved exchange'}${position.exchangeSource !== 'explicit' ? ' (inferred)' : ''}`,
    position.currency ?? 'Unresolved currency',
    verifiedNse ? position.pricingListing!.providerSymbol : position.providerSymbol || 'Symbol derived from listing',
  ].filter(Boolean)
  return <p className="listing-facts">
    {facts.join(' · ')}
    {verifiedNse && <span className="nse-priced-label"> · Priced via NSE{importedExchange && importedExchange !== 'NSE' ? `, imported ${importedExchange}` : ''}</span>}
    {statement && <span className="listing-statement"> · Statement says {statement}</span>}
  </p>
}

function defaultCorrection(position: Position): InstrumentCorrection {
  return { ticker: position.ticker, type: position.type, exchange: position.exchange ?? 'OTHER', currency: position.currency ?? 'INR', providerSymbol: position.providerSymbol ?? '', isin: position.isin ?? '', sector: position.sector ?? '' }
}

export function InstrumentReview({ onClose, autoFocus = true }: { onClose?: () => void; autoFocus?: boolean }) {
  const { positions, confirmInstrument, confirmNsePricing, settings } = useStore()
  const holdings = positions.filter((position) => position.type !== 'mutual-fund')
    .sort((a, b) => Number(needsInstrumentReview(b)) - Number(needsInstrumentReview(a)))
  const pending = holdings.filter(needsInstrumentReview)
  const reviewCount = pending.length
  const reviewRef = useRef<HTMLElement>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<InstrumentCorrection | null>(null)
  const [saving, setSaving] = useState(false)
  const [approvingAll, setApprovingAll] = useState(false)
  const [approvingNse, setApprovingNse] = useState(false)
  const [nsePlan, setNsePlan] = useState<NseApprovalPlan | null>(null)
  const [error, setError] = useState('')
  const [bulkError, setBulkError] = useState('')
  const [message, setMessage] = useState('')
  const selected = holdings.find((position) => position.id === selectedId)
  const needsProviderSymbol = draft?.exchange === 'BSE' && isNumericBseScripCode(draft.ticker)
  const nsePending = holdings.filter((position) => !hasVerifiedNsePricing(position))
  const sourceSwitches = nsePlan?.matches.filter(({ position }) => importedBse(position)) ?? []
  const unmatchedReview = nsePlan?.unmatched.filter(needsInstrumentReview).length ?? 0
  const dialogRef = useRef<HTMLDialogElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const currentRef = useRef({ positions, settings })
  currentRef.current = { positions, settings }

  useEffect(() => {
    if (!settings.allowExternalData || settings.hideValues) {
      controllerRef.current?.abort()
      setNsePlan(null)
      setApprovingNse(false)
      setSaving(false)
      setBulkError('')
      setMessage('')
    }
    return () => controllerRef.current?.abort()
  }, [settings.allowExternalData, settings.hideValues])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (nsePlan && !dialog.open) dialog.showModal()
    if (!nsePlan && dialog.open) {
      dialog.close()
      returnFocusRef.current?.focus()
    }
  }, [nsePlan])

  function canContinue(controller: AbortController): boolean {
    return !controller.signal.aborted && !!currentRef.current.settings.allowExternalData && !currentRef.current.settings.hideValues
  }

  function dismissNsePlan(reviewFirst = false) {
    const first = nsePlan?.matches.find(({ position }) => importedBse(position))?.position
    controllerRef.current?.abort()
    setNsePlan(null)
    if (reviewFirst && first) review(first)
  }

  async function approveNsePlan(plan: NseApprovalPlan, controller: AbortController) {
    if (!canContinue(controller)) return
    setSaving(true)
    setApprovingNse(true)
    setNsePlan(null)
    let approved = 0
    const notApproved = plan.unmatched.map((position) => position.id)
    const failures: string[] = []
    try {
      for (const { position, candidate } of plan.matches) {
        if (!canContinue(controller)) return
        const current = currentRef.current.positions.find((item) => item.id === position.id)
        if (!current || current.isin !== position.isin || current.type !== position.type
          || current.exchange !== position.exchange || current.reportedExchange !== position.reportedExchange
          || current.providerSymbol !== position.providerSymbol) { notApproved.push(position.id); continue }
        try {
          await confirmNsePricing(current.id, candidate)
          approved += 1
        } catch (cause) {
          notApproved.push(position.id)
          failures.push(cause instanceof Error ? cause.message : 'The pricing source could not be saved.')
        }
      }
      if (canContinue(controller)) {
        const left = notApproved.flatMap((id) => currentRef.current.positions.filter((item) => item.id === id))
        const needReview = left.filter(needsInstrumentReview).length
        setMessage(nseResultMessage(approved, needReview, left.length - needReview, currentRef.current.positions.filter(hasVerifiedNsePricing).length))
        if (failures.length) setBulkError(`${failures.length} could not be saved. ${failures[0]}`)
      }
    } finally {
      if (controllerRef.current === controller) { setSaving(false); setApprovingNse(false) }
    }
  }

  async function findNseMatches() {
    if (saving || nsePlan || !settings.allowExternalData || settings.hideValues || !nsePending.length) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSaving(true)
    setApprovingNse(true)
    setBulkError('')
    setMessage('')
    const eligible = nsePending.filter((position) => hasInrDenomination(position) && !!position.isin)
    try {
      const candidates = await loadNseInstrumentTypes(eligible, controller.signal)
      if (!canContinue(controller)) return
      const matches = eligible.flatMap((position) => {
        const exact = candidates.filter((candidate) => candidate.isin === position.isin)
        return exact.length === 1 ? [{ position, candidate: exact[0] }] : []
      })
      const plan = { matches, unmatched: nsePending.filter((position) => !matches.some((match) => match.position.id === position.id)) }
      if (matches.some(({ position }) => importedBse(position))) setNsePlan(plan)
      else await approveNsePlan(plan, controller)
    } catch (cause) {
      if (canContinue(controller)) setBulkError(cause instanceof Error ? cause.message : 'NSE matches could not be checked. Try again.')
    } finally {
      if (controllerRef.current === controller) { setSaving(false); setApprovingNse(false) }
    }
  }

  useEffect(() => {
    const section = reviewRef.current
    if (!section || !onClose || !autoFocus) return
    section.focus({ preventScroll: true })
    section.scrollIntoView({ block: 'nearest' })
  }, [])

  function review(position: Position) {
    setSelectedId(position.id)
    setDraft(defaultCorrection(position))
    setError('')
    setBulkError('')
    setMessage('')
  }

  async function approveAll() {
    if (saving || !pending.length) return
    setSaving(true)
    setApprovingAll(true)
    setError('')
    setBulkError('')
    setMessage('')
    let approved = 0
    const failures: string[] = []
    try {
      for (const position of pending) {
        try {
          if (!hasInrDenomination(position)) throw new Error('Import a corrected INR statement before reviewing this listing.')
          await confirmInstrument(position.id, defaultCorrection(position))
          approved += 1
          if (position.id === selectedId) { setSelectedId(null); setDraft(null) }
        } catch (cause) {
          failures.push(`${position.name || position.ticker}: ${cause instanceof Error ? cause.message : 'The listing could not be saved.'}`)
        }
      }
      if (approved) setMessage(`${approved} default listing${approved === 1 ? '' : 's'} approved. Earlier tracked balances stay as recorded.`)
      if (failures.length) setBulkError(`${failures.length} listing${failures.length === 1 ? ' still needs' : 's still need'} review. ${failures.join(' ')}`)
    } finally { setSaving(false); setApprovingAll(false) }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!selected || !draft || saving) return
    setSaving(true)
    setError('')
    try {
      await confirmInstrument(selected.id, {
        ...draft, ticker: draft.ticker.trim(), providerSymbol: draft.providerSymbol?.trim() || undefined,
        isin: draft.isin?.trim() || undefined, sector: draft.sector?.trim() || undefined,
      })
      setSelectedId(null)
      setDraft(null)
      setMessage('Listing correction saved. Future prices and research use the reviewed listing; earlier tracked balances stay as recorded.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The listing correction could not be saved. Your edits are still here.')
    } finally { setSaving(false) }
  }

  if (!holdings.length) return null
  if (settings.hideValues) return <section id="instrument-review" ref={reviewRef} tabIndex={-1} aria-label="Review instrument listings" className="panel instrument-review fund-review">
    <div className="instrument-review-head">
      <h2>Review listings</h2>
      {onClose && <button className="icon-btn" type="button" aria-label="Close listing review" onClick={onClose}><ActionIcon name="close" /></button>}
    </div>
    <HiddenValuesState />
  </section>
  return <section id="instrument-review" ref={reviewRef} tabIndex={-1} aria-label="Review instrument listings" className={`panel instrument-review fund-review${reviewCount > 0 ? ' review-required' : ''}`}>
    <div className="instrument-review-head">
      <div><h2>Listing details</h2><span className="hint">{reviewCount > 0 ? `${reviewCount} listing${reviewCount === 1 ? ' needs' : 's need'} confirmation` : 'No listings need review'}</span></div>
      {onClose && <button className="icon-btn" type="button" aria-label="Close listing review" onClick={onClose}><ActionIcon name="close" /></button>}
    </div>
    <div className="instrument-review-scroll" role="region" aria-label="Instrument listings" tabIndex={0}>
      {(nsePending.length > 0 || reviewCount > 0) && <div className="nse-approval-actions">
        {nsePending.length > 0 && <button type="button" className="btn btn--primary btn--small" aria-busy={approvingNse} disabled={saving || !!nsePlan || !settings.allowExternalData} onClick={() => void findNseMatches()}>{approvingNse ? 'Checking NSE matches…' : 'Auto-approve NSE matches'}</button>}
        {reviewCount > 0 && <button type="button" className="btn btn--secondary btn--small" aria-busy={approvingAll} disabled={saving || !!nsePlan} onClick={() => void approveAll()}>{approvingAll ? 'Approving default listings…' : 'Approve all default listings'}</button>}
        <span className="hint nse-approval-hint">{BSE_PRICING_NOTICE} Auto-approve uses exact ISIN matches.</span>
        {!settings.allowExternalData && <span className="hint">Market data is paused because this workspace changed in another tab. Reload to continue.</span>}
      </div>}
      {bulkError && <p className="hint down" role="alert">{bulkError}</p>}
      {message && <p className="hint" role="status">{message}</p>}
      {holdings.map((position) => <div key={position.id} className="instrument-review-item">
        <div className="folio-row">
          <div className="listing-item-header">
            <span className="sym" title={position.name || position.ticker}>{position.name || position.ticker}</span>
            <div className="listing-item-actions">
              <span className={`listing-item-status${needsInstrumentReview(position) ? ' listing-item-status--pending' : ''}`}>{needsInstrumentReview(position) ? 'Needs review' : 'Ready'}</span>
              <button type="button" className="btn btn--secondary btn--small" disabled={saving || !hasInrDenomination(position)} aria-expanded={selectedId === position.id} onClick={() => review(position)}>Review listing</button>
            </div>
          </div>
          <div className="folio-copy listing-copy">
            <ListingFacts position={position} />
            {position.identityIssue && position.identityIssue !== BSE_PRICING_NOTICE && <span className="hint down">{position.identityIssue}</span>}
            {!hasInrDenomination(position) && <span className="hint">Import a corrected INR statement to review this listing. Original unsupported amounts are retained.</span>}
          </div>
        </div>
        {selected?.id === position.id && draft && hasInrDenomination(selected) && <form className="import-preview" aria-label="Review instrument listing" onSubmit={(event) => void save(event)}>
          <strong style={{ overflowWrap: 'anywhere' }}>{selected.name || selected.ticker}</strong>
          <p className="hint" style={{ overflowWrap: 'anywhere' }}>Current listing: {listing(selected)}</p>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
            <label className="statement-field">Symbol<input className="input" required autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={100} value={draft.ticker} onChange={(event) => setDraft({ ...draft, ticker: event.target.value, providerSymbol: '' })} /></label>
            <label className="statement-field">Asset type<select className="select" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value as InstrumentCorrection['type'] })}><option value="stock">Stock</option><option value="etf">ETF</option><option value="other">Other</option></select></label>
            <label className="statement-field">Exchange<select className="select" value={draft.exchange} onChange={(event) => setDraft({ ...draft, exchange: event.target.value as Exchange, providerSymbol: '' })}>{EXCHANGES.map((exchange) => <option key={exchange} value={exchange}>{exchange === 'OTHER' ? 'Other / unresolved' : exchange}</option>)}</select></label>
            <label className="statement-field">{`Price symbol, ${needsProviderSymbol ? 'required' : 'optional'}`}<input className="input" required={needsProviderSymbol} autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={100} value={draft.providerSymbol ?? ''} placeholder={needsProviderSymbol ? 'Enter the matching BSE price symbol' : 'Leave blank to derive from the listing'} onChange={(event) => setDraft({ ...draft, providerSymbol: event.target.value })} /></label>
            <label className="statement-field">ISIN, optional<input className="input" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={12} value={draft.isin ?? ''} onChange={(event) => setDraft({ ...draft, isin: event.target.value })} /></label>
            <label className="statement-field">Sector, optional<input className="input" maxLength={100} value={draft.sector ?? ''} onChange={(event) => setDraft({ ...draft, sector: event.target.value })} /></label>
          </div>
          <p className="hint" style={{ overflowWrap: 'anywhere' }}>Reviewed listing: {listing(draft)}</p>
          <p className="hint">{needsProviderSymbol ? 'Numeric BSE codes need a confirmed price symbol ending in .BO. Keep the BSE exchange; imported values stay in use until corrected.' : 'Confirm the symbol and exchange with your INR statement. Changing either clears the price symbol.'}</p>
          <div className="import-actions"><button type="submit" className="btn btn--primary" aria-busy={saving && !approvingAll} disabled={saving || !draft.ticker.trim()}>{saving && !approvingAll ? 'Saving correction…' : 'Save listing correction'}</button><button type="button" className="btn btn--ghost" disabled={saving} onClick={() => { setSelectedId(null); setDraft(null); setError('') }}>Cancel listing review</button></div>
          {error && <p className="hint down" role="alert">{error}</p>}
        </form>}
      </div>)}
    </div>
    <dialog ref={dialogRef} className="nse-approval-dialog" aria-labelledby="nse-approval-title" aria-describedby="nse-approval-description"
      onCancel={(event) => { event.preventDefault(); dismissNsePlan() }}>
      {nsePlan && <div className="nse-approval-card">
        <h3 id="nse-approval-title">Use NSE prices for matched holdings?</h3>
        <p id="nse-approval-description">{sourceSwitches.length} imported BSE {sourceSwitches.length === 1 ? 'holding has' : 'holdings have'} a verified NSE match. Valuations will use NSE prices. Your imported exchange, quantity and purchase details stay as recorded.</p>
        <ul className="nse-approval-matches">{sourceSwitches.map(({ position, candidate }) => <li key={position.id}><strong>{position.name || position.ticker}</strong><span>BSE → NSE · {candidate.providerSymbol}</span></li>)}</ul>
        <p className="hint">NSE prices may differ from BSE prices.{unmatchedReview > 0 ? ` ${plural(unmatchedReview, 'unmatched holding needs', 'unmatched holdings need')} individual review.` : ''}</p>
        <div className="import-actions"><button className="btn btn--primary" type="button" onClick={() => { if (controllerRef.current) void approveNsePlan(nsePlan, controllerRef.current) }}>Use NSE prices &amp; approve</button><button className="btn btn--ghost" type="button" onClick={() => dismissNsePlan(true)}>Review individually</button></div>
      </div>}
    </dialog>
  </section>
}
