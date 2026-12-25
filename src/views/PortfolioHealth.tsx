import { useEffect, useMemo, useState } from 'react'
import { getCachedHealthReference, loadHealthReference } from '../healthReference'
import type { HealthReference } from '../healthReferenceProtocol'
import type { InvestmentSnapshot } from '../investmentWorkspace'
import type { HistoryPoint } from '../live'
import type { HoldingSpan } from '../portfolioBackcast'
import { useMarketCapPositions } from '../useMarketCapPositions'
import { buildPortfolioHealth, type HealthCheck, type HealthStatus } from '../portfolioHealth'
import { HiddenValuesState } from './HiddenValuesState'
import './portfolioHealth.css'

const STATUS_LABELS: Record<HealthStatus, string> = { good: 'Good', watch: 'To watch', high: 'High', unavailable: 'Unavailable' }
const NO_SPANS: HoldingSpan[] = []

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

  const checks = useMemo(() => buildPortfolioHealth({ snapshot, positions, reference, referenceLoading: !settled, spans, nifty, historyLoading }),
    [snapshot, positions, reference, settled, spans, nifty, historyLoading])
  const total = (status: HealthStatus) => checks.filter((check) => check.status === status).length
  const good = total('good'), rated = checks.length - total('unavailable')
  const rest = ([['high', 'high'], ['watch', 'to watch'], ['unavailable', 'unavailable']] as const)
    .flatMap(([status, text]) => total(status) ? [`${total(status)} ${text}`] : []).join(' · ')

  return <section className="panel insight-panel insight-panel--wide portfolio-health" aria-label="Portfolio health check">
    <div className="panel-head"><div className="panel-head-titles"><span className="panel-title">Portfolio health check</span></div></div>
    {hideValues ? <HiddenValuesState /> : !checks.length ? <div className="chart-empty">Current prices are unavailable. The health check needs priced holdings.</div> : <>
      <div className="health-verdict">
        <div><strong>{rated ? `${good} of ${rated}` : '—'}</strong><span>{rated ? 'checks look good' : 'No checks ready yet'}</span></div>
        {rest && <p>{rest}</p>}
        <div className="health-segments" aria-hidden="true">{checks.map((check) => <i key={check.id} className={`is-${check.status}`} />)}</div>
      </div>
      <ul className="health-list">
        {checks.map((check) => <HealthRow key={check.id} check={check} open={open === check.id} onToggle={() => setOpen((current) => current === check.id ? null : check.id)} />)}
      </ul>
    </>}
  </section>
}

function HealthRow({ check, open, onToggle }: { check: HealthCheck; open: boolean; onToggle: () => void }) {
  const detailId = `health-detail-${check.id}`
  return <li className={`health-row is-${check.status}`} data-check={check.id}>
    <button type="button" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={onToggle}>
      <span className="health-name">{check.label}</span>
      <span className="health-summary">{check.summary}</span>
      <strong className="health-reading">{check.reading}</strong>
      <span className="health-status">{STATUS_LABELS[check.status]}</span>
      <i className="health-chevron" aria-hidden="true" />
    </button>
    {open && <div className="health-detail" id={detailId}>
      {check.holdings.length > 0 && <dl>{check.holdings.map((holding) => <div key={holding.id}><dt title={holding.name}>{holding.name}</dt><dd>{holding.detail}</dd></div>)}</dl>}
      <p>{check.about}</p>
    </div>}
  </li>
}
