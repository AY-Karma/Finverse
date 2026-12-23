import { useEffect, useMemo, useRef, useState } from 'react'
import { resolveYahooSymbol } from '../live'
import type { HistoryPoint } from '../live'
import { instrumentLabel } from '../instruments'
import { marketData } from '../marketData'
import type { Position } from '../types'
import { useStore } from '../useStore'
import { dateFormatter, numberFormatter } from '../formatters'
import { gainTone, quoteKey, signedPercent } from '../valuation'
import { InteractiveTrendChart } from './InteractiveTrendChart'
import './historyPanel.css'

const RANGES: { label: string; days: number }[] = [
  { label: '1M', days: 31 },
  { label: '3M', days: 92 },
  { label: '6M', days: 184 },
  { label: '1Y', days: 366 },
  { label: '2Y', days: 731 },
]

const LINE_COLOR = 'var(--chart-portfolio)'
const COST_LINE_COLOR = 'var(--chart-invested)'
const WATCH_LINE_COLOR = 'var(--chart-benchmark)'

const DAY_MS = 24 * 60 * 60 * 1000
const DATE_FORMAT = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
/** A series this much shorter than its range (a recent listing) is described by its start date instead. */
const FULL_RANGE_SHARE = 0.85

interface HistoryLevel { value: number; label: string; color?: string }

/** Levels far from the traded range would flatten the price line, so they are described under the chart instead. */
function splitLevels(levels: HistoryLevel[], low: number, high: number) {
  const margin = Math.max((high - low) * 0.5, high * 0.05)
  return {
    drawn: levels.filter(({ value }) => value >= low - margin && value <= high + margin),
    outside: levels.filter(({ value }) => value < low - margin || value > high + margin),
  }
}

type HistoryChartRow = {
  at: number
  close: number | undefined
}

function historyRows(points: HistoryPoint[]): HistoryChartRow[] {
  let breakBefore = false
  const dated = points.flatMap((point) => {
    const at = Date.parse(point?.date)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(point?.date) || !Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== point.date) {
      breakBefore = true
      return []
    }
    const row = { at, close: Number.isFinite(point.close) && point.close > 0 ? point.close : undefined, breakBefore }
    breakBefore = false
    return [row]
  }).sort((a, b) => a.at - b.at)
  const rows: HistoryChartRow[] = []
  for (const point of new Map(dated.map((row) => [row.at, row])).values()) {
    const previous = rows[rows.length - 1]
    if (previous && previous.close !== undefined && point.breakBefore) {
      rows.push({ at: previous.at + (point.at - previous.at) / 2, close: undefined })
    }
    rows.push({ at: point.at, close: point.close })
  }
  return rows
}

const axisFormat = numberFormatter({ maximumFractionDigits: 0 })
function fmtY(v: number): string {
  return Math.abs(v) >= 1000
    ? axisFormat.format(v)
    : v.toFixed(2)
}
const formatPrice = (value: number) => `\u20b9${fmtY(value)}`
/** Whole-rupee grid lines read better without paise. */
const formatAxis = (value: number, step: number) => step >= 1 && Number.isInteger(value) ? `\u20b9${axisFormat.format(value)}` : formatPrice(value)
const signedPrice = (value: number) => `${value > 0 ? '+' : value < 0 ? '\u2212' : ''}${formatPrice(Math.abs(value))}`

interface HistoryResult {
  key: string
  points: HistoryPoint[]
  usedLabel: string
  loading: boolean
  error: string | null
}

export function HistoryPanel({ position, active = true, watchLevels = [] }: { position: Position; active?: boolean; watchLevels?: HistoryLevel[] }) {
  const { settings } = useStore()
  const [rangeDays, setRangeDays] = useState(366)
  const [retryAttempt, setRetryAttempt] = useState(0)
  const [result, setResult] = useState<HistoryResult | null>(null)

  const holding = position
  const listingUnconfirmed = position.type === 'stock' || position.type === 'etf' ? !resolveYahooSymbol(position) : false
  const holdingRef = useRef(holding)
  holdingRef.current = holding
  const requestIdentity = JSON.stringify([
    holding.id, quoteKey(holding), holding.type, holding.providerSymbol, holding.exchange,
    holding.currency, holding.reportedCurrency, holding.isin, holding.identityIssue,
    holding.type === 'mutual-fund' ? holding.name : holding.ticker, holding.mfScheme?.code,
  ])
  const requestKey = JSON.stringify([requestIdentity, rangeDays, retryAttempt])
  const currentResult = active && settings.allowExternalData && result?.key === requestKey ? result : null
  const points = currentResult?.points ?? []
  const loading = currentResult?.loading ?? false
  const error = currentResult?.error ?? null
  const usedLabel = currentResult?.usedLabel ?? ''

  useEffect(() => {
    const requestedHolding = holdingRef.current
    if (!active) return
    if (!settings.allowExternalData) {
      setResult(null)
      return
    }
    let alive = true
    const controller = new AbortController()
    const key = JSON.stringify([requestIdentity, rangeDays, retryAttempt])
    const label = instrumentLabel(requestedHolding)
    const isMf = requestedHolding.type === 'mutual-fund'
    const usedLabel = isMf ? 'mfapi.in' : resolveYahooSymbol(requestedHolding) ?? label
    setResult((previous) => ({ key, points: previous?.key === key ? previous.points : [], usedLabel, loading: true, error: null }))
    const to = new Date()
    const from = new Date(to.getTime() - rangeDays * 24 * 60 * 60 * 1000)
    const run = async () => {
      try {
        const points = await marketData.history(requestedHolding, from, to, controller.signal)
        if (!alive) return
        const error = points.length > 0 ? null : requestedHolding.type === 'other'
          ? `Price history is unavailable for “${label}” from the current provider.`
          : isMf
            ? `Couldn't find “${label}” on mfapi.in, or no NAVs exist for this range.`
            : resolveYahooSymbol(requestedHolding)
              ? `No price data for “${label}” from the provider. Retry later.`
              : `Confirm this listing in Settings to load price history for “${label}”.`
        setResult({ key, points, usedLabel, loading: false, error })
      } catch {
        if (!alive) return
        setResult({ key, points: [], usedLabel, loading: false, error: isMf
          ? `Couldn't load NAV history for “${label}”. Please try again.`
          : `Couldn't load price history for “${label}”. Please try again.` })
      }
    }
    void run()
    return () => {
      alive = false
      controller.abort()
    }
  }, [requestIdentity, rangeDays, retryAttempt, active, settings.allowExternalData])

  const chartData = useMemo(
    () => historyRows(points),
    [points],
  )

  const isMf = holding.type === 'mutual-fund'
  const rangeLabel = RANGES.find((range) => range.days === rangeDays)?.label ?? ''
  const summary = useMemo(() => {
    const closes = chartData.filter((row): row is { at: number; close: number } => row.close !== undefined)
    if (closes.length < 2) return null
    const first = closes[0], last = closes[closes.length - 1]
    const values = closes.map((row) => row.close)
    const low = Math.min(...values), high = Math.max(...values)
    return {
      low, high, last,
      change: last.close - first.close,
      pct: (last.close - first.close) / first.close * 100,
      position: high > low ? (last.close - low) / (high - low) * 100 : null,
      since: last.at - first.at < rangeDays * DAY_MS * FULL_RANGE_SHARE ? DATE_FORMAT.format(first.at) : null,
    }
  }, [chartData, rangeDays])

  const levels = useMemo(() => {
    const all: HistoryLevel[] = [
      ...(Number.isFinite(holding.buyPrice) && holding.buyPrice > 0 ? [{ value: holding.buyPrice, color: COST_LINE_COLOR, label: 'Avg cost' }] : []),
      ...watchLevels.filter((level) => Number.isFinite(level.value)),
    ]
    return summary ? splitLevels(all, summary.low, summary.high) : { drawn: [], outside: [] }
  }, [holding.buyPrice, watchLevels, summary])
  const references = useMemo(() => levels.drawn.map((level) => ({ ...level, color: level.color ?? WATCH_LINE_COLOR })), [levels])

  const noun = isMf ? 'NAV' : 'price'
  const sourceLabel = isMf ? 'NAV from mfapi.in' : `${usedLabel.endsWith('.BO') ? 'BSE' : 'NSE'} daily close via Yahoo`
  const rangeName = summary?.since ? '' : `${rangeLabel} `

  return (
    <div className="history-panel chart-open">
      <div className="history-head">
        <div className="history-heading">
          <h3>{isMf ? 'NAV history' : 'Price history'}</h3>
          {settings.allowExternalData && active && !error && <p className="history-change">
            {summary ? <><strong className={gainTone(summary.pct)}>{signedPercent(summary.pct)}</strong><span>{signedPrice(summary.change)} {summary.since ? `since ${summary.since}` : `in ${rangeLabel}`}</span></> : '\u00a0'}
          </p>}
        </div>
        <div className="history-range seg" role="group" aria-label="Date range">
          {RANGES.map((r) => (
            <button key={r.label} type="button" className="range-btn" aria-pressed={rangeDays === r.days} onClick={() => setRangeDays(r.days)}>{r.label}</button>
          ))}
        </div>
      </div>

      <div className="history-body">
        {!settings.allowExternalData ? (
          <p className="hint muted">Market data is paused because this workspace changed in another tab. Reload to continue.</p>
        ) : !active ? (
          <p className="hint muted">Open this view to load price history.</p>
        ) : (
          <div className="history-stage" aria-busy={loading}>
            {loading && <div className="history-skeleton">
              <span className="sr-only" role="status">Loading {noun} history</span>
              <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true"><path d="M0 150 C60 140 80 100 140 112 S230 160 290 120 S380 60 440 82 S540 50 600 36" /></svg>
            </div>}
            {!loading && summary && <>
              <div className="history-chart">
                <InteractiveTrendChart
                  key={`${requestIdentity}-${rangeDays}`}
                  rows={chartData}
                  lines={[{ key: 'close', label: isMf ? 'NAV' : 'Close', color: LINE_COLOR }]}
                  valueFormatter={formatPrice}
                  axisFormatter={formatAxis}
                  yAxisLabel={`${isMf ? 'NAV' : 'Price'} (${holding.currency ?? 'INR'})`}
                  appearance="price"
                  fitAll
                  clearReferenceLabels
                  referenceLines={references}
                />
              </div>
              {summary.position != null && <dl className="history-extent">
                <div><dt>{rangeName ? `${rangeName}low` : 'Low'}</dt><dd>{formatPrice(summary.low)}</dd></div>
                <span className="history-extent-track" aria-hidden="true"><i style={{ left: `${summary.position}%` }} /></span>
                <div><dt>{rangeName ? `${rangeName}high` : 'High'}</dt><dd>{formatPrice(summary.high)}</dd></div>
              </dl>}
              {levels.outside.map((level) => <p className="history-note" key={`${level.label}-${level.value}`}>{level.label === 'Avg cost' ? 'Your average cost of' : 'Your alert at'} {formatPrice(level.value)} is {level.value > summary.high ? 'above' : 'below'} this chart.</p>)}
              <p className="history-note">{sourceLabel} · to {DATE_FORMAT.format(summary.last.at)}</p>
            </>}
            {error && <div className="history-error" role="alert"><p>{error}</p>{!listingUnconfirmed && <button type="button" className="btn btn--secondary btn--small" onClick={() => setRetryAttempt((attempt) => attempt + 1)}>Retry</button>}</div>}
            {!loading && !summary && !error && <p className="history-empty">Not enough data in this range.</p>}
          </div>
        )}
      </div>
    </div>
  )
}
