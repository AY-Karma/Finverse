import { useMemo, useState } from 'react'
import { numberFormatter } from '../formatters'
import { COMPARISON_PERIODS, historyForPeriod, periodAvailable, type ComparisonPeriod } from '../marketComparison'
import { usePortfolioBackcast } from '../usePortfolioBackcast'
import { useStore } from '../useStore'
import { formatCurrency, gainTone, signedCurrency, signedPercent } from '../valuation'
import { ComparisonSketch } from './ComparisonSketch'
import { HiddenValuesState } from './HiddenValuesState'
import { TwoLineChart, type LinePoint } from './TwoLineChart'
import './portfolioPerformance.css'

type Scope = 'all' | 'equity' | 'mutual'
type Point = { at: number; value: number; invested: number }
const COMPACT_CURRENCY = numberFormatter({ style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 2 })
/** Weekends and holidays can put the first close a few days inside a period that is otherwise complete. */
const MARKET_BREAK_MS = 5 * 24 * 60 * 60 * 1000

/** The full amount where it fits beside the chart. */
function lineAmount(amount: number): string {
  const full = formatCurrency(amount)
  return full.length <= 10 ? full : COMPACT_CURRENCY.format(amount)
}

export function PortfolioPerformance({ scope = 'all' }: { scope?: Scope }) {
  const { snapshot, settings } = useStore()
  const [selectedMode, setSelectedMode] = useState<'estimated' | 'recorded'>('estimated')
  const [selectedPeriod, setSelectedPeriod] = useState<ComparisonPeriod>('1y')
  const positions = useMemo(() => scope === 'all' ? snapshot.positions : snapshot.positions.filter((position) => (
    scope === 'mutual' ? position.type === 'mutual-fund' : position.type !== 'mutual-fund'
  )), [scope, snapshot.positions])
  const { backcast, history, loading, error, refreshing, retry, cancel, requestAll } = usePortfolioBackcast({
    positions, quotes: snapshot.quotes, allowExternalData: settings.allowExternalData,
  })
  const mode = scope === 'all' ? selectedMode : 'estimated'
  const recordedAvailable = scope === 'all' && snapshot.history.length >= 2
  const fullHistory: Point[] = mode === 'recorded' ? snapshot.history : history
  const latestAt = fullHistory[fullHistory.length - 1]?.at ?? 0
  const periods = COMPARISON_PERIODS.filter(({ id }) => periodAvailable(fullHistory, id, latestAt + MARKET_BREAK_MS))
  const period = periods.some(({ id }) => id === selectedPeriod) ? selectedPeriod : 'all'
  const rows = useMemo(() => historyForPeriod(fullHistory, period, latestAt).map(({ at, value, invested }) => ({ ts: at, main: value, other: invested })), [fullHistory, period, latestAt])
  const hasHistory = rows.length >= 2
  const partial = mode === 'estimated' && hasHistory && backcast && backcast.holdingsIncluded < backcast.holdingsTotal ? backcast : null

  const choosePeriod = (next: ComparisonPeriod) => {
    setSelectedPeriod(next)
    if (next === 'all' && mode === 'estimated') requestAll()
  }

  return (
    <section className="portfolio-performance" aria-label="Portfolio performance">
      <div className="panel-head">
        <div className="panel-head-titles"><span className="panel-title">Portfolio performance</span></div>
        {recordedAvailable && <div className="seg seg--plain" role="group" aria-label="Performance history method">
          <button type="button" onClick={() => setSelectedMode('estimated')} aria-pressed={mode === 'estimated'} title="Today's holdings at past prices">Estimated</button>
          <button type="button" onClick={() => setSelectedMode('recorded')} aria-pressed={mode === 'recorded'} title="Your balance as saved each market day">Recorded</button>
        </div>}
      </div>
      {settings.hideValues ? <HiddenValuesState /> : <>
        {mode === 'estimated' && hasHistory && (error || refreshing) && <div className="performance-retry" role="status">
          <span>{refreshing ? 'Updating past prices…' : 'Update failed. Showing saved prices.'}</span>
          <button type="button" className="benchmark-retry" onClick={refreshing ? cancel : retry}>{refreshing ? 'Cancel update' : 'Retry history'}</button>
        </div>}
        {hasHistory ? <>
          <PerformanceAnswer latest={rows[rows.length - 1]} />
          <TwoLineChart key={`${scope}:${mode}:${period}`} points={rows} label="Value and invested amount, by day" names={['Value', rows[rows.length - 1].other > 0 ? 'Invested' : null]} format={lineAmount}
            since={<><b>{periodChange(rows[0].main, rows[rows.length - 1].main, mode === 'recorded')}</b> since </>} />
          {periods.length > 1 && <div className="seg seg--plain performance-periods" role="group" aria-label="Performance period">
            {periods.map(({ id, label }) => <button type="button" key={id} aria-pressed={period === id} onClick={() => choosePeriod(id)}>{label}</button>)}
          </div>}
          <p className="performance-method-note">{mode === 'estimated' ? 'Today’s holdings at past prices'
            : `Balances include cash flows and account changes.${snapshot.history.some((balance) => balance.dataQuality) ? ' Earlier data may be unverified.' : ''}`}
            {partial && <span className="performance-coverage"> · {partial.holdingsIncluded} of {partial.holdingsTotal} holdings, {partial.coveragePct.toFixed(0)}% of your portfolio</span>}</p>
        </> : <div className="chart-empty chart-empty--tracking">
          <ComparisonSketch loading={loading && positions.length > 0} />
          <strong>{positions.length === 0 ? 'No holdings in this view' : loading ? 'Loading past prices' : settings.allowExternalData ? 'Past prices are unavailable' : 'Market data paused'}</strong>
          <span>{positions.length === 0 ? 'Pick another holding type to see its performance.' : loading ? 'This can take a few seconds.' : settings.allowExternalData ? 'Try again in a moment.' : recordedAvailable ? 'Reload this tab to resume, or switch to Recorded.' : 'Reload this tab to resume.'}</span>
          {positions.length > 0 && settings.allowExternalData && !loading && <button type="button" className="benchmark-retry" onClick={retry}>Retry history</button>}
        </div>}
      </>}
    </section>
  )
}

/** Recorded balances also move when money is added or withdrawn, so their change is not shown as a return. */
function periodChange(first: number, last: number, recorded: boolean): string {
  return recorded || first <= 0 ? signedCurrency(last - first) : signedPercent((last / first - 1) * 100, 1)
}

/** The distance between the two lines as one sentence. Their amounts are beside them. */
function PerformanceAnswer({ latest }: { latest: LinePoint }) {
  if (latest.other <= 0) return <p className="chart-answer performance-answer"><span>Invested amount unavailable</span></p>
  const share = Math.round((latest.main / latest.other - 1) * 1000) / 10
  return <p className="chart-answer performance-answer">
    <strong className={gainTone(share) || undefined}>{share ? `${Math.abs(share).toFixed(1)}%` : 'Level'}</strong>
    <span>{share ? share > 0 ? 'above' : 'below' : 'with'} what you invested</span>
  </p>
}
