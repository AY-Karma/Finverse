import { useEffect, useMemo, useState } from 'react'
import { getCachedHealthReference, loadHealthReference } from '../healthReference'
import type { HealthReference } from '../healthReferenceProtocol'
import type { InvestmentSnapshot } from '../investmentWorkspace'
import type { HistoryPoint } from '../live'
import type { HoldingSpan } from '../portfolioBackcast'
import { buildPortfolioHealth, type HealthCheck, type PortfolioHealth as Health } from '../portfolioHealth'
import { useMarketCapPositions } from '../useMarketCapPositions'
import { HiddenValuesState } from './HiddenValuesState'
import './portfolioHealth.css'

const NO_SPANS: HoldingSpan[] = []
const tone = (share: number | null) => share == null ? undefined : share > 0 ? 'down' : 'up'
const reading = (share: number | null) => share == null ? '—' : share > 0 ? `${share.toFixed(1)}%` : 'None'

/** One strip per check. Every strip is the whole portfolio in the same order, so a holding stays in one column. */
export function PortfolioHealth({ snapshot, spans = NO_SPANS, nifty, historyLoading, allowExternalData, hideValues }: {
  snapshot: InvestmentSnapshot
  spans?: HoldingSpan[]
  nifty: HistoryPoint[]
  historyLoading: boolean
  allowExternalData: boolean
  hideValues: boolean
}) {
  const [reference, setReference] = useState<HealthReference | null>(() => allowExternalData ? getCachedHealthReference() : null)
  const [settled, setSettled] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const { positions } = useMarketCapPositions(snapshot.positions, snapshot.quotes, allowExternalData, hideValues)
  const hasStocks = snapshot.positions.some((position) => position.type === 'stock')

  useEffect(() => {
    if (!allowExternalData || !hasStocks) { setReference(null); setSettled(true); return }
    const controller = new AbortController()
    setSettled(false)
    void loadHealthReference(controller.signal).then((value) => { if (!controller.signal.aborted) setReference(value) })
      .catch(() => { /* The two checks that need it say so. */ })
      .finally(() => { if (!controller.signal.aborted) setSettled(true) })
    return () => controller.abort()
  }, [allowExternalData, hasStocks])

  const health = useMemo(() => buildPortfolioHealth({ snapshot, positions, reference, referenceLoading: !settled, spans, nifty, historyLoading }),
    [snapshot, positions, reference, settled, spans, nifty, historyLoading])

  return <section className="panel insight-panel insight-panel--wide portfolio-health" aria-label="Portfolio health check">
    <div className="panel-head"><div className="panel-head-titles"><span className="panel-title">Portfolio health check</span></div></div>
    {hideValues ? <HiddenValuesState /> : !health.checks.length ? <div className="chart-empty">No priced holdings to check yet.</div> : <>
      <p className="health-answer"><strong className={tone(health.share)}>{reading(health.share)}</strong> of your money needs a look</p>
      <ul className="health-checks">
        {health.checks.map((check) => <Check key={check.id} check={check} holdings={health.holdings} open={open === check.id}
          onToggle={() => setOpen((current) => current === check.id ? null : check.id)} />)}
      </ul>
    </>}
  </section>
}

function Check({ check, holdings, open, onToggle }: { check: HealthCheck; holdings: Health['holdings']; open: boolean; onToggle: () => void }) {
  const flagged = new Set(check.flagged.map((holding) => holding.id))
  const detailId = `health-${check.id}`
  return <li data-check={check.id}>
    <button type="button" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={onToggle}>
      <span className="health-label">{check.label}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></span>
      <span className="health-strip" aria-hidden="true" style={{ gridTemplateColumns: holdings.map((holding) => `minmax(0, ${holding.weight}fr)`).join(' ') }}>
        {holdings.map((holding) => <i key={holding.id} className={flagged.has(holding.id) ? 'is-flagged' : undefined} title={holding.name} />)}
      </span>
      <strong className={tone(check.share)}>{reading(check.share)}</strong>
    </button>
    {open && <div className="health-detail" id={detailId}>
      {check.flagged.length > 0 && <dl>{check.flagged.map((holding) => <div key={holding.id}><dt>{holding.name}</dt><dd>{holding.detail}</dd></div>)}</dl>}
      <p>{check.note}</p>
    </div>}
  </li>
}
