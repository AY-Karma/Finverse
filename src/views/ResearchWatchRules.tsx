import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from 'react'
import { monitorRuleObservations, type MonitorRule, type RuleCondition } from '../monitor'
import type { Position } from '../types'
import { useStore } from '../useStore'
import type { MonitorController } from '../useMonitor'
import { numberFormatter } from '../formatters'
import { visibleQuotes } from '../privacy'
import { effectivePrice, hasSupportedValuationCurrency, isLiveQuote, signedPercent } from '../valuation'
import './researchWatchRules.css'

const ICONS: Record<RuleCondition, string> = { price_above: 'M4 17l6-6 4 4 6-10M14 5h6v6', price_below: 'M4 7l6 6 4-4 6 10M14 19h6v-6', daily_move: 'M3 12h4l3-7 4 14 3-7h4' }
const level = numberFormatter({ maximumFractionDigits: 2 })

/** `subject` is "Price", "NAV" or, while values are hidden, the neutral "Level". */
function conditionLabel(condition: RuleCondition, subject: string): string {
  return condition === 'daily_move' ? 'Daily move over' : `${subject} ${condition === 'price_above' ? 'above' : 'below'}`
}

function ruleLevel(rule: Pick<MonitorRule, 'condition' | 'threshold'>): string {
  return rule.condition === 'daily_move' ? `${level.format(rule.threshold)}%` : `₹${level.format(rule.threshold)}`
}

/** Accepts what people type or paste ("₹1,200", "3 %"), but only plain decimals: no 1e3 or 0x10. */
function parseLevel(text: string): number | null {
  const plain = text.replace(/[₹,%\s]/g, '')
  if (!/^(\d+\.?\d*|\.\d+)$/.test(plain)) return null
  const value = Number(plain)
  return Number.isFinite(value) && value > 0 ? value : null
}

interface ResearchWatchRulesProps { controller: MonitorController; position: Position }

/** Watch rules for one holding: their live state and a quick way to add another. Keyed so a draft never moves to another holding. */
export function ResearchWatchRules(props: ResearchWatchRulesProps) {
  return <HoldingWatchRules key={props.position.id} {...props} />
}

function HoldingWatchRules({ controller, position }: ResearchWatchRulesProps) {
  const { liveQuotes, workspaceReadOnly } = useStore()
  const [condition, setCondition] = useState<RuleCondition>('price_above')
  const [threshold, setThreshold] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [menuId, setMenuId] = useState<string | null>(null)
  const [notice, setNotice] = useState(false)
  const addRef = useRef<HTMLButtonElement>(null)
  const levelRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const returnFocus = useRef(false)
  const id = useId()
  const rules = controller.rules.filter((rule) => rule.holdingId === position.id && !rule.unresolved)
  const observations = monitorRuleObservations(rules, controller.positions, liveQuotes, controller.now, controller.allowExternalData)
  const hide = controller.hideValues
  const supported = !position.identityIssue && hasSupportedValuationCurrency(position)
  const formOpen = adding && !hide
  const subject = hide ? 'Level' : position.type === 'mutual-fund' ? 'NAV' : 'Price'
  const quotes = visibleQuotes(controller.allowExternalData, liveQuotes)
  const price = effectivePrice(position, quotes)
  const daily = condition === 'daily_move'
  const blocked = hide ? 'Turn off Hide values to add a watch rule.' : !supported ? 'Watch rules need a confirmed INR listing.' : undefined

  useEffect(() => {
    if (formOpen) {
      levelRef.current?.focus({ preventScroll: true })
      formRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
    else if (returnFocus.current) { returnFocus.current = false; addRef.current?.focus() }
  }, [formOpen])

  // The confirmation has been read by then; the rule itself stays in the list.
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(false), 6000)
    return () => clearTimeout(timer)
  }, [notice, controller.statusMessage])

  /** Why a level cannot be saved, or an empty string. */
  function levelProblem(value: number | null): string {
    if (value == null) return daily ? 'Enter a percentage, such as 3.' : `Enter a price above zero${price ? `, such as ${level.format(price)}` : ''}.`
    if (daily && value > 100) return 'Enter a percentage up to 100.'
    if (!daily && price && value > price * 100) return 'That is over 100 times the current price.'
    return rules.some((rule) => rule.condition === condition && rule.threshold === value) ? 'You already have this rule.' : ''
  }

  function openForm() {
    setNotice(false)
    setMenuId(null)
    setError('')
    setAdding(true)
  }

  function closeForm() {
    returnFocus.current = true
    setThreshold('')
    setError('')
    setAdding(false)
  }

  function remove(rule: MonitorRule, row: HTMLElement | null) {
    const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLButtonElement>('.rd-watch-more') ?? addRef.current
    setMenuId(null)
    setNotice(true)
    controller.deleteRule(rule.id)
    requestAnimationFrame(() => next?.focus())
  }

  function toggle(rule: MonitorRule, row: HTMLElement | null) {
    setMenuId(null)
    setNotice(true)
    controller.toggleRule(rule.id)
    requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.rd-watch-more')?.focus())
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const value = parseLevel(threshold)
    const problem = levelProblem(value)
    if (value == null || problem) { setError(problem); levelRef.current?.focus(); return }
    setNotice(true)
    if (controller.saveRule({ holdingId: position.id, condition, threshold: value })) closeForm()
  }

  function closeMenuOnEscape(event: KeyboardEvent<HTMLElement>, ruleId: string) {
    if (event.key !== 'Escape' || menuId !== ruleId) return
    setMenuId(null)
    event.currentTarget.querySelector<HTMLButtonElement>('.rd-watch-more')?.focus()
  }

  function closeMenuOnBlur(event: FocusEvent<HTMLElement>, ruleId: string) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMenuId((current) => current === ruleId ? null : current)
  }

  const hint = daily ? 'Alerts on a rise or fall of this size in one day.'
    : price == null ? '' : `${isLiveQuote(position, quotes) ? `${subject} now` : `Imported ${subject === 'NAV' ? 'NAV' : 'price'}`} ₹${level.format(price)}`

  return <section className="rd-watch" aria-labelledby={`${id}-title`}>
    <div className="rd-watch-head">
      <h3 id={`${id}-title`}>Watch rules</h3>
      {!formOpen && <button ref={addRef} type="button" className="rd-watch-add" disabled={Boolean(blocked) || workspaceReadOnly} title={blocked} onClick={openForm}>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>Add rule
      </button>}
    </div>
    {formOpen && <form ref={formRef} className="rd-watch-form" onSubmit={submit} noValidate onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setNotice(false); closeForm() } }}>
      <label className="rd-watch-field"><span>Alert when</span>
        <span className="rd-watch-control">
          <select value={condition} onChange={(event) => { setCondition(event.target.value as RuleCondition); setError('') }}>
            {(['price_above', 'price_below', 'daily_move'] as const).map((item) => <option key={item} value={item}>{conditionLabel(item, subject)}</option>)}
          </select>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg>
        </span>
      </label>
      <label className="rd-watch-field"><span>{daily ? 'Move' : 'Level'}</span>
        <span className="rd-watch-control">
          {!daily && <span className="rd-watch-affix" aria-hidden="true">₹</span>}
          <input ref={levelRef} inputMode="decimal" enterKeyHint="done" autoComplete="off" aria-label={daily ? 'Move in percent' : 'Level in rupees'} aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} placeholder={daily ? 'e.g. 3' : price == null ? undefined : `e.g. ${level.format(price)}`}
            value={threshold} onChange={(event) => { setThreshold(event.target.value); setError('') }} />
          {daily && <span className="rd-watch-affix" aria-hidden="true">%</span>}
        </span>
      </label>
      <div className="rd-watch-form-actions">
        <button type="submit" className="btn btn--primary">Save</button>
        <button type="button" className="btn btn--ghost" onClick={() => { setNotice(false); closeForm() }}>Cancel</button>
      </div>
      {error ? <p className="rd-watch-error" id={`${id}-error`} role="alert">{error}</p> : hint && <p className="rd-watch-hint" id={`${id}-hint`}>{hint}</p>}
    </form>}
    {rules.length > 0 ? <ul className="rd-watch-list">
      {rules.map((rule) => {
        const observation = observations.get(rule.id)
        const live = rule.active && !hide && observation?.state === 'Active' ? observation : undefined
        const state = !rule.active ? 'Paused' : hide ? null : live?.matched ? 'Triggered' : live?.distance !== undefined ? `${live.distance.toFixed(1)}${rule.condition === 'daily_move' ? ' pts' : '%'} away`
          : observation?.state === 'Unavailable' ? 'Unavailable' : controller.allowExternalData ? 'Waiting for a price' : 'Market data paused'
        const now = live?.quote && (rule.condition === 'daily_move' ? `${signedPercent(live.quote.changePct!)} today` : `₹${level.format(live.quote.price)} now`)
        const label = conditionLabel(rule.condition, subject)
        const open = menuId === rule.id
        return <li key={rule.id} data-state={!rule.active ? 'paused' : live?.matched ? 'triggered' : 'watching'}
          onKeyDown={(event) => closeMenuOnEscape(event, rule.id)} onBlur={(event) => closeMenuOnBlur(event, rule.id)}>
          <svg className="rd-watch-icon" data-condition={rule.condition} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[rule.condition]} /></svg>
          <div className="rd-watch-copy">
            <span className="rd-watch-rule">{label} <strong>{hide ? '••••' : ruleLevel(rule)}</strong></span>
            {(now || state) && <span className="rd-watch-meta">{now && <span className="rd-watch-now">{now}</span>}{now && state && ' · '}{state && <span className="rd-watch-state">{state}</span>}</span>}
          </div>
          <button type="button" className="rd-watch-more" aria-label={`${open ? 'Close' : 'Manage'} rule: ${label}${hide ? '' : ` ${ruleLevel(rule)}`}`} aria-expanded={open} aria-controls={`${id}-${rule.id}`} onClick={() => setMenuId(open ? null : rule.id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{open ? <path d="M7 7l10 10M17 7 7 17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /> : <><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></>}</svg>
          </button>
          <div className="rd-watch-menu-actions" id={`${id}-${rule.id}`} hidden={!open}>
            <button type="button" disabled={workspaceReadOnly} onClick={(event) => toggle(rule, event.currentTarget.closest('li'))}>{rule.active ? 'Pause' : 'Resume'}</button>
            <button type="button" className="rd-watch-delete" disabled={workspaceReadOnly} onClick={(event) => remove(rule, event.currentTarget.closest('li'))}>Delete</button>
          </div>
        </li>
      })}
    </ul> : !formOpen && <p className="rd-watch-empty">{!hide && blocked || `Get an Overview alert when ${hide ? 'a level is crossed' : `the ${subject === 'NAV' ? 'NAV' : 'price'} crosses a level`}.`}</p>}
    <p className="rd-watch-status" role="status">{notice ? controller.statusMessage : ''}</p>
  </section>
}
