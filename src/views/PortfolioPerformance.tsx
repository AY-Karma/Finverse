import { useMemo, useState, type CSSProperties } from 'react'
import { dateFormatter, numberFormatter } from '../formatters'
import { COMPARISON_PERIODS, historyForPeriod, periodAvailable, type ComparisonPeriod } from '../marketComparison'
import { usePortfolioBackcast } from '../usePortfolioBackcast'
import { useStore } from '../useStore'
import { formatCurrency, gainTone, signedCurrency, signedPercent } from '../valuation'
import { ComparisonSketch } from './ComparisonSketch'
import { HiddenValuesState } from './HiddenValuesState'
import { InteractiveTrendChart } from './InteractiveTrendChart'
import './portfolioPerformance.css'

type Scope = 'all' | 'equity' | 'mutual'
type Point = { at: number; value: number; invested: number }
const PERFORMANCE_LINES = [{ key: 'value', label: 'Value', color: 'var(--chart-value)' }, { key: 'invested', label: 'Invested', color: 'var(--chart-invested)', dashed: true }]
const AXIS_CURRENCY = [0, 1, 2, 3].map((digits) => numberFormatter({ style: 'currency', currency: 'INR', notation: 'compact', minimumFractionDigits: digits, maximumFractionDigits: digits }))
const TAG_CURRENCY = numberFormatter({ style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 2 })
const FULL_DATE = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
/** Weekends and holidays can put the first close a few days inside a period that is otherwise complete. */
const MARKET_BREAK_MS = 5 * 24 * 60 * 60 * 1000

/** Axis amount with just enough decimals that neighbouring grid lines never share a label. */
function axisValue(amount: number, step: number) {
  const size = Math.abs(amount), unit = size >= 1e7 ? 1e7 : size >= 1e5 ? 1e5 : size >= 1e3 ? 1e3 : 1
  const digits = amount === 0 ? 0 : [0, 1, 2].find((count) => Math.abs(step / unit * 10 ** count - Math.round(step / unit * 10 ** count)) < 1e-6) ?? 3
  return AXIS_CURRENCY[digits].format(amount)
}
const tagValue = (amount: number) => TAG_CURRENCY.format(amount)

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
  const rows = useMemo(() => historyForPeriod(fullHistory, period, latestAt).map(({ at, value, invested }) => ({ at, value, invested })), [fullHistory, period, latestAt])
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
        <div className="seg" role="group" aria-label="Performance history method">
          <button type="button" onClick={() => setSelectedMode('estimated')} aria-pressed={mode === 'estimated'} title="Today's holdings at past prices">Estimated</button>
          <button type="button" onClick={() => setSelectedMode('recorded')} aria-pressed={mode === 'recorded'} disabled={!recordedAvailable} title={scope !== 'all' ? 'Recorded balances cover all holdings' : recordedAvailable ? 'Your balance as saved each market day' : 'Available after two market days'}>Recorded</button>
        </div>
      </div>
      {settings.hideValues ? <HiddenValuesState /> : <>
        {mode === 'estimated' && hasHistory && (error || refreshing) && <div className="performance-retry" role="status">
          <span>{refreshing ? 'Updating past prices…' : 'Update failed. Showing saved prices.'}</span>
          <button type="button" className="btn btn--secondary" onClick={refreshing ? cancel : retry}>{refreshing ? 'Cancel update' : 'Retry history'}</button>
        </div>}
        {hasHistory ? <>
          <PerformanceAnswer latest={rows[rows.length - 1]} coverage={partial && `Value of ${partial.holdingsIncluded} of ${partial.holdingsTotal} holdings, ${partial.coveragePct.toFixed(0)}% of your portfolio`} />
          <div className="performance-window">
            <PeriodChange rows={rows} recorded={mode === 'recorded'} />
            {periods.length > 1 && <div className="seg performance-periods" role="group" aria-label="Performance period">
              {periods.map(({ id, label }) => <button type="button" key={id} aria-pressed={period === id} onClick={() => choosePeriod(id)}>{label}</button>)}
            </div>}
          </div>
          <div className="performance-chart">
            <InteractiveTrendChart
              key={`${scope}:${mode}:${period}`}
              rows={rows}
              lines={PERFORMANCE_LINES}
              valueFormatter={formatCurrency}
              axisFormatter={axisValue}
              tagFormatter={tagValue}
              differenceLabel="Gain or loss"
              yAxisLabel="Value"
              appearance="insight"
              fitAll
              shadeGap
              endTags
              showArea={false}
            />
          </div>
          <PerformanceRange rows={rows} />
          <p className="performance-method-note">{mode === 'estimated'
            ? `Today's holdings at past prices, up to ${FULL_DATE.format(latestAt)}`
            : `Balances include cash flows and account changes.${snapshot.history.some((balance) => balance.dataQuality) ? ' Earlier data may be unverified.' : ''}`}</p>
        </> : <div className="chart-empty chart-empty--tracking">
          <ComparisonSketch loading={loading && positions.length > 0} />
          <strong>{positions.length === 0 ? 'No holdings in this view' : loading ? 'Loading past prices' : settings.allowExternalData ? 'Past prices are unavailable' : 'Market data paused'}</strong>
          <span>{positions.length === 0 ? 'Pick another holding type to see its performance.' : loading ? 'This can take a few seconds.' : settings.allowExternalData ? 'Try again in a moment.' : recordedAvailable ? 'Reload this tab to resume, or switch to Recorded.' : 'Reload this tab to resume.'}</span>
          {positions.length > 0 && settings.allowExternalData && !loading && <button type="button" className="btn btn--secondary" onClick={retry}>Retry history</button>}
        </div>}
      </>}
    </section>
  )
}

/** What the holdings are worth, then how that compares with what they cost. */
function PerformanceAnswer({ latest, coverage }: { latest: Point; coverage: string | null }) {
  const gain = latest.value - latest.invested
  const tone = gainTone(gain)
  return <div className="performance-answer">
    {coverage && <span className="performance-coverage">{coverage}</span>}
    <p className="performance-value"><strong>{formatCurrency(latest.value)}</strong>{latest.invested > 0 && <b className={tone}>{signedPercent(gain / latest.invested * 100)}</b>}</p>
    <p className="performance-verdict">{latest.invested <= 0 ? 'Invested amount unavailable' : tone === '' ? <>Level with the <b>{formatCurrency(latest.invested)}</b> you invested</>
      : <>{formatCurrency(Math.abs(gain))} {tone === 'up' ? 'above' : 'below'} the <b>{formatCurrency(latest.invested)}</b> you invested</>}</p>
  </div>
}

/** Recorded balances also move when money is added or withdrawn, so their change is not shown as a return. */
function PeriodChange({ rows, recorded }: { rows: Point[]; recorded: boolean }) {
  const first = rows[0], change = rows[rows.length - 1].value - first.value
  return <p className="performance-change">
    <b className={recorded ? undefined : gainTone(change)}>{signedCurrency(change)}{!recorded && first.value > 0 && ` (${signedPercent(change / first.value * 100)})`}</b>
    <span>{recorded && 'balance change '}since {FULL_DATE.format(first.at)}</span>
  </p>
}

/** Where the latest value sits between the period's lowest and highest. */
function PerformanceRange({ rows }: { rows: Point[] }) {
  const low = rows.reduce((least, row) => row.value < least.value ? row : least)
  const high = rows.reduce((most, row) => row.value > most.value ? row : most)
  if (low.value === high.value) return null
  const now = (rows[rows.length - 1].value - low.value) / (high.value - low.value) * 100
  return <div className="performance-range">
    <span className="performance-range-track" aria-hidden="true" style={{ '--now': `${now.toFixed(1)}%` } as CSSProperties}><i /></span>
    <span>Low <b>{formatCurrency(low.value)}</b><small>{FULL_DATE.format(low.at)}</small></span>
    <span>High <b>{formatCurrency(high.value)}</b><small>{FULL_DATE.format(high.at)}</small></span>
  </div>
}
