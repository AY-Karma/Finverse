import { useEffect, useMemo, useRef, useState } from 'react'
import type { LiveQuote, Position } from '../types'
import { marketData } from '../marketData'
import { calculateHoldingMarketMoves, holdingMovePeriod, holdingMoveToday, uniqueMarketHoldings, type HoldingMoveRange, type HoldingPriceHistories, type HoldingMarketMove } from '../holdingMarketMoves'
import { dateFormatter } from '../formatters'
import { formatCurrency, formatPercent, hasSupportedValuationCurrency, quoteKey, signedCurrency } from '../valuation'
import { SegmentBar } from './SegmentBar'
import { MoverCards } from './MoverCards'
import { MovementCalculationHelp } from './MovementCalculationHelp'
import './holdingMarketMoves.css'

export function HoldingMarketMoves({ positions, quotes, allowExternalData, range, customFrom }: {
  positions: Position[]
  quotes: Record<string, LiveQuote>
  allowExternalData: boolean
  range: HoldingMoveRange
  customFrom: string
}) {
  const today = holdingMoveToday()
  const period = holdingMovePeriod(range, customFrom, today)
  const holdings = useMemo(() => uniqueMarketHoldings(positions), [positions])
  const key = JSON.stringify([period?.from, period?.to, holdings.map((holding) => [quoteKey(holding), holding.identityIssue])])
  const [state, setState] = useState<{ key: string; histories: HoldingPriceHistories; loading: boolean }>({ key: '', histories: {}, loading: false })
  const [retryAttempt, setRetryAttempt] = useState(0)
  const loadedRequest = useRef('')
  const requestKey = `${key}:${retryAttempt}`

  useEffect(() => {
    if (!allowExternalData || !period) { loadedRequest.current = ''; return }
    if (loadedRequest.current === requestKey) return
    let alive = true
    const controller = new AbortController()
    const candidates = holdings.filter((holding) => !holding.identityIssue && hasSupportedValuationCurrency(holding))
    setState((current) => ({ key, histories: current.key === key ? current.histories : {}, loading: true }))
    const run = async () => {
      const histories: HoldingPriceHistories = {}
      let cursor = 0
      await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
        while (cursor < candidates.length && !controller.signal.aborted) {
          const position = candidates[cursor++]
          try {
            histories[quoteKey(position)] = await marketData.history(position, new Date(`${period.historyFrom}T00:00:00Z`), new Date(`${period.to}T23:59:59Z`), controller.signal)
          } catch { histories[quoteKey(position)] = [] }
        }
      }))
      if (alive) {
        loadedRequest.current = requestKey
        setState((current) => {
          if (current.key === key) {
            for (const [holdingKey, points] of Object.entries(current.histories)) {
              if (!histories[holdingKey]?.length) histories[holdingKey] = points
            }
          }
          return { key, histories, loading: false }
        })
      }
    }
    void run()
    return () => { alive = false; controller.abort() }
  }, [allowExternalData, key, requestKey])

  const active = state.key === key ? state : { histories: {}, loading: true }
  const result = useMemo(() => calculateHoldingMarketMoves(holdings, quotes, active.histories, period?.from ?? '', today), [holdings, quotes, active.histories, period?.from, today])
  if (!allowExternalData) return <p className="hint">Market data is paused because this workspace changed in another tab. Reload to continue.</p>
  if (!period) return <p className="hint">Choose a valid start date through today.</p>
  if (active.loading && !result.rows.length) return <p className="hint" role="status">Loading market prices…</p>
  return <div className="period-moves">
    <HoldingMarketMoveResults result={result} from={period.from} />
    {result.coveredCount < result.totalCount && <button type="button" className="benchmark-retry" disabled={active.loading} onClick={() => setRetryAttempt((attempt) => attempt + 1)}>{active.loading ? 'Retrying missing prices…' : 'Retry period prices'}</button>}
  </div>
}

export function HoldingMarketMoveResults({ result, from, compact = false }: {
  result: ReturnType<typeof calculateHoldingMarketMoves>
  from: string
  compact?: boolean
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const ranked = useMemo(() => result.rows.filter((row) => row.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)), [result.rows])
  const rowsByChange = useMemo(() => [...result.rows].sort((a, b) => b.change - a.change), [result.rows])
  if (!result.rows.length) return <p className="hint">Opening and recent market prices are unavailable for this period. Imported statement prices are excluded.</p>
  const largest = ranked.slice(0, 5)
  const others = ranked.slice(5)
  const remainingChange = others.reduce((sum, row) => sum + row.change, 0)
  const maximum = Math.max(...result.rows.map((row) => Math.abs(row.change)), 1)
  const movers = (rows: HoldingMarketMove[]) => rows.slice(0, 5).map((row) => ({
    id: row.key, label: row.label, name: row.label, size: Math.abs(row.change) / maximum * 100, text: signedCurrency(row.change), detail: formatPercent(row.changePct),
  }))
  const table = <div className="holding-move-table-scroll"><table>
        <thead><tr><th scope="col">Holding</th><th scope="col">Price change</th><th scope="col">Impact</th></tr></thead>
        <tbody>{rowsByChange.map((row) => <tr key={row.key}><td title={`Price observations: ${row.from} to ${row.through}`}>{row.label}</td><td>{formatPercent(row.changePct)}</td><td className={row.change > 0 ? 'up' : row.change < 0 ? 'down' : undefined}>{formatCurrency(row.change)}</td></tr>)}</tbody>
      </table></div>
  return <div className={`holding-market-moves${compact ? ' holding-market-moves--compact' : ''}`}>
    {compact && <div className="movement-breakdown-head"><span className="score-label">Largest contributors</span><MovementCalculationHelp /></div>}
    {compact ? <>
      {largest.length > 0 ? <ol className="holding-move-ranked-list" aria-label="Largest period contributions by amount">
        {largest.map((row) => <li className="holding-move-ranked-row" key={row.key}>
          <span className="holding-move-identity"><span className="holding-move-name" title={row.label}>{row.label}</span><span className="holding-move-pct">{formatPercent(row.changePct)}</span></span>
          <strong className={row.change > 0 ? 'up' : 'down'}>{signedCurrency(row.change)}</strong>
          <SegmentBar className="holding-move-ranked-track" segments={[{ value: Math.abs(row.change), color: row.change > 0 ? 'green' : 'red' }]} scale={maximum} />
        </li>)}
      </ol> : <p className="hint">No rise or fall over this period.</p>}
      {others.length > 0 && <div className="holding-move-remainder"><span>Other holdings <small>{others.length}</small></span><strong className={remainingChange > 0 ? 'up' : remainingChange < 0 ? 'down' : undefined}>{signedCurrency(remainingChange)}</strong></div>}
    </> : ranked.length > 0 ? <MoverCards
      gainers={movers(ranked.filter((row) => row.change > 0))}
      losers={movers(ranked.filter((row) => row.change < 0))}
      summary={{ gainers: 'Added the most to your value.', losers: 'Took the most from your value.' }}
      aside={<div className="holding-move-summary"><strong className={result.totalChange > 0 ? 'up' : result.totalChange < 0 ? 'down' : undefined}>{signedCurrency(result.totalChange)}</strong><MovementCalculationHelp /></div>}
      more={{ key: 'all', label: 'All', count: result.coveredCount, content: <div className="holding-move-all"><div tabIndex={0} role="group" aria-label="All holding moves">{table}{result.unavailable.length > 0 && <p className="hint">Unavailable for this period: {result.unavailable.join(', ')}</p>}</div></div> }}
    /> : <p className="hint">No rise or fall over this period.</p>}
    {!compact && <p className="hint">Since {dateFormatter({ day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${from}T00:00:00`))} · {result.coveredCount} of {result.totalCount} holdings covered</p>}
    {compact && <details className="holding-move-details" onToggle={(event) => { if (event.target === event.currentTarget) setDetailsOpen(event.currentTarget.open) }}>
      <summary>All holding moves <span>{result.coveredCount}</span></summary>
      {detailsOpen && table}
      {result.unavailable.length > 0 && <details className="holding-move-unavailable"><summary>Unavailable for this period <span>{result.unavailable.length}</span></summary><p className="hint">{result.unavailable.join(', ')}</p></details>}
    </details>}
  </div>
}
