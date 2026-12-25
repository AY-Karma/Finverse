import { Fragment, useEffect, useMemo, useState } from 'react'
import { getCachedHealthReference, loadHealthReference } from '../healthReference'
import type { HealthReference } from '../healthReferenceProtocol'
import type { InvestmentSnapshot } from '../investmentWorkspace'
import type { HistoryPoint } from '../live'
import type { HoldingSpan } from '../portfolioBackcast'
import { buildPortfolioHealth, type HealthRow } from '../portfolioHealth'
import { useMarketCapPositions } from '../useMarketCapPositions'
import { HiddenValuesState } from './HiddenValuesState'
import './portfolioHealth.css'

const NO_SPANS: HoldingSpan[] = []
const SHOWN = 5

/** A report on the holdings: only those with a problem, each figure beside the name, red where it is the problem. */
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
  const { positions } = useMarketCapPositions(snapshot.positions, snapshot.quotes, allowExternalData, hideValues)
  const hasStocks = snapshot.positions.some((position) => position.type === 'stock')

  useEffect(() => {
    if (!allowExternalData || !hasStocks) { setReference(null); setSettled(true); return }
    const controller = new AbortController()
    setSettled(false)
    void loadHealthReference(controller.signal).then((value) => { if (!controller.signal.aborted) setReference(value) })
      .catch(() => { /* The report says what could not be checked. */ })
      .finally(() => { if (!controller.signal.aborted) setSettled(true) })
    return () => controller.abort()
  }, [allowExternalData, hasStocks])

  const health = useMemo(() => buildPortfolioHealth({ snapshot, positions, reference, referenceLoading: !settled, spans, nifty, historyLoading }),
    [snapshot, positions, reference, settled, spans, nifty, historyLoading])

  return <section className="panel insight-panel insight-panel--wide portfolio-health" aria-label="Portfolio health check">
    <div className="panel-head"><div className="panel-head-titles"><span className="panel-title">Portfolio health check</span></div></div>
    {hideValues ? <HiddenValuesState /> : !health.applies ? <div className="chart-empty">No priced holdings to check yet.</div> : <div className="health-report">
      <p className="health-answer">{health.share == null ? health.loading ? 'Checking your holdings…' : 'Nothing found in the checks that could run'
        : <><strong className={health.share > 0 ? 'down' : 'up'}>{health.share > 0 ? `${health.share.toFixed(1)}%` : 'None'}</strong> of your money needs a look</>}</p>
      {health.rows.length > 0 && <HealthTable rows={health.rows} />}
      {health.clear.length + health.missing.length > 0 && <ul className="health-clear">
        {health.clear.map((text) => <li key={text}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" /></svg>{text}</li>)}
        {health.missing.map((text) => <li key={text} className="is-missing"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8h8" /></svg>{text}</li>)}
      </ul>}
    </div>}
  </section>
}

function HealthTable({ rows }: { rows: HealthRow[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  // A column appears only when it holds a problem, so the table never carries a check that found nothing.
  const gaps = rows.some((row) => row.over.gap), ratios = rows.some((row) => row.over.earnings)
  const columns = 3 + Number(gaps) + Number(ratios)
  return <div className="health-holdings">
    <table>
      <thead><tr><th scope="col"><span className="sr-only">Holding</span></th><th scope="col">Share</th>{gaps && <th scope="col">vs NIFTY</th>}{ratios && <th scope="col">P/E</th>}<td className="health-arrow" /></tr></thead>
      <tbody>{(all ? rows : rows.slice(0, SHOWN)).map((row) => <Fragment key={row.id}>
        <tr data-holding={row.id} className={open === row.id ? 'is-open' : undefined} onClick={() => setOpen((current) => current === row.id ? null : row.id)}>
          <th scope="row"><button type="button" aria-expanded={open === row.id} aria-controls={open === row.id ? `health-${row.id}` : undefined}><span>{row.name}{row.marker && <small className="down">{row.marker}</small>}</span></button></th>
          <td className={row.over.weight ? 'down' : undefined}>{row.weight.toFixed(1)}%</td>
          {gaps && <td className={row.over.gap ? 'down' : undefined}>{row.gap == null ? '—' : <>{row.gap <= -1 ? '−' : row.gap >= 1 ? '+' : ''}{Math.trunc(Math.abs(row.gap))}<span className="health-unit"> pts</span></>}</td>}
          {ratios && <td className={row.over.earnings ? 'down' : undefined}>{row.earnings?.toFixed(1) ?? '—'}</td>}
          <td className="health-arrow"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></td>
        </tr>
        {open === row.id && <tr className="health-reasons" id={`health-${row.id}`}><td colSpan={columns}><div>{row.reasons.map((reason) => <p key={reason}>{reason}</p>)}</div></td></tr>}
      </Fragment>)}</tbody>
    </table>
    {rows.length > SHOWN && <button type="button" className="health-more" aria-expanded={all} onClick={() => setAll((value) => !value)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
  </div>
}
