import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { effectivePrice, formatCurrency, formatPercent, gainTone, signedCurrency, signedPercent, signedPoints } from '../valuation'
import { privateValue } from '../privacy'
import { BENCHMARKS, marketData } from '../marketData'
import type { SectorAllocation } from '../investmentWorkspace'
import { useStore } from '../useStore'
import { usePortfolioBackcast } from '../usePortfolioBackcast'
import { portfolioDataLabels } from '../portfolioDataLabels'
import { dateFormatter } from '../formatters'
import { buildContributionColumns, type ContributionBarItem, type ContributionDisplay } from '../contributionBars'
import { InteractiveTrendChart } from './InteractiveTrendChart'
import { PortfolioWelcome } from './PortfolioWelcome'
import { HiddenValuesState } from './HiddenValuesState'
import { backcastCoverage, PortfolioRiskChecks } from './PortfolioRiskChecks'
import { SessionContributors } from './SessionContributors'
import './insights.css'
import './holdingInsights.css'
import { HoldingMarketMoves } from './HoldingMarketMoves'
import { ComparisonSketch } from './ComparisonSketch'
import { ComparisonPeriodSwitch, MarketComparisonSummary } from './MarketComparisonSummary'
import { COMPARISON_PERIODS, historyForPeriod, periodAvailable, type ComparisonPeriod } from '../marketComparison'
import { ExposureCards } from './ExposureCards'
import { MoverCards } from './MoverCards'
import { PortfolioHealth } from './PortfolioHealth'
import { holdingMovePeriod, holdingMoveToday } from '../holdingMarketMoves'

const BENCHMARK_REUSE_MS = 5 * 60_000

type BenchmarkPoint = { ts: number; portfolio: number; benchmark?: number }
type ContributionRange = 'today' | 'month' | 'year' | 'custom'

export function InsightsView({ onRequestImport }: { onRequestImport: () => void }) {
  const { snapshot, settings } = useStore()
  const [contributionRange, setContributionRange] = useState<ContributionRange>('today')
  const [customFrom, setCustomFrom] = useState('')
  const [appliedContribution, setAppliedContribution] = useState<{ range: ContributionRange; from: string }>({ range: 'today', from: '' })
  const appliedRange = appliedContribution.range
  const today = holdingMoveToday()

  function selectContributionRange(range: ContributionRange) {
    setContributionRange(range)
    if (range === 'custom') {
      setCustomFrom('')
      return
    }
    setAppliedContribution({ range, from: '' })
  }

  function applyCustomStart(value: string) {
    if (value >= '1900-01-01' && holdingMovePeriod('custom', value, today)) {
      setAppliedContribution({ range: 'custom', from: value })
    }
  }

  // Touch date pickers (the iOS calendar and wheel) report every day the finger passes over. Applying each one
  // refetches prices and reflows the header under the open picker, which can leave it stuck, so on touch the
  // date applies when the picker closes.
  function changeCustomStart(input: HTMLInputElement) {
    setCustomFrom(input.value)
    const pickerOpen = document.activeElement === input && window.matchMedia?.('(pointer: coarse)').matches
    if (!pickerOpen) applyCustomStart(input.value)
  }
  const [benchmarkId, setBenchmarkId] = useState('nifty-50')
  const [comparisonPeriod, setComparisonPeriod] = useState<ComparisonPeriod>('all')
  const selectedBenchmark = BENCHMARKS.find((item) => item.id === benchmarkId) ?? BENCHMARKS[0]
  const [benchmarkPoints, setBenchmarkPoints] = useState<{ date: string; close: number }[]>([])
  const [benchmarkLoading, setBenchmarkLoading] = useState(false)
  const [benchmarkError, setBenchmarkError] = useState(false)
  const [benchmarkReload, setBenchmarkReload] = useState(0)
  /** Kept while another benchmark is compared, so the health check always measures against the same index. */
  const [niftyPoints, setNiftyPoints] = useState<typeof benchmarkPoints>([])
  const reusableBenchmark = useRef<{ key: string; at: number; points: typeof benchmarkPoints } | null>(null)
  const [contributionDisplay, setContributionDisplay] = useState<ContributionDisplay>('price')
  const [sessionExpanded, setSessionExpanded] = useState(false)
  const summaryRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!sessionExpanded) return
    const position = () => {
      const summary = summaryRef.current
      const detail = summary?.querySelector<HTMLElement>('#session-detail')
      if (!summary || !detail) return
      const box = summary.getBoundingClientRect()
      const below = window.innerHeight - box.bottom - 16
      const above = box.top - 16
      const showBelow = below >= Math.min(detail.scrollHeight, 440) || below >= above
      detail.style.top = showBelow ? 'calc(100% + 8px)' : 'auto'
      detail.style.bottom = showBelow ? 'auto' : 'calc(100% + 8px)'
      detail.style.maxHeight = `${Math.max(120, Math.min(440, showBelow ? below : above))}px`
    }
    const dismiss = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return
      const trigger = summaryRef.current?.querySelector('#session-kpi')
      const detail = summaryRef.current?.querySelector('#session-detail')
      if (!trigger?.contains(event.target) && !detail?.contains(event.target)) {
        setSessionExpanded(false)
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setSessionExpanded(false)
      summaryRef.current?.querySelector<HTMLButtonElement>('#session-kpi')?.focus()
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('click', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('click', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [sessionExpanded])

  const { backcast, history: backcastHistory, loading: backcastLoading, error: backcastError, retry: retryBackcast, days: backcastDays, key: backcastKey } = usePortfolioBackcast({
    positions: snapshot.positions, quotes: snapshot.quotes, allowExternalData: settings.allowExternalData,
  })

  const contributionColumns = useMemo(() => buildContributionColumns(snapshot.contributions.map((item) => ({
    id: item.id,
    label: item.symbol.length > 14 ? `${item.symbol.slice(0, 13)}…` : item.symbol,
    name: item.symbol,
    dailyPriceChange: item.dailyPriceChange,
    dailyPriceChangePct: item.dailyPriceChangePct,
  })), contributionDisplay), [contributionDisplay, snapshot.contributions])
  const analyticsHistory = backcastHistory
  const trackedAvailable = snapshot.history.length >= 2

  useEffect(() => {
    const symbol = selectedBenchmark.symbol
    if (!settings.allowExternalData || snapshot.positions.length === 0 || !symbol) {
      reusableBenchmark.current = null
      setBenchmarkPoints([])
      setBenchmarkError(false)
      setBenchmarkLoading(false)
      return
    }
    const requestKey = JSON.stringify([symbol, backcastDays, backcastKey, benchmarkReload])
    const cached = reusableBenchmark.current
    if (cached?.key === requestKey && Date.now() - cached.at < BENCHMARK_REUSE_MS) {
      setBenchmarkPoints(cached.points)
      setBenchmarkError(false)
      setBenchmarkLoading(false)
      return
    }
    let alive = true
    const controller = new AbortController()
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    setBenchmarkPoints([])
    setBenchmarkError(false)
    setBenchmarkLoading(true)
    const to = new Date()
    const from = new Date(to.getTime() - backcastDays * 24 * 60 * 60 * 1000)
    const load = async (attempt: number) => {
      let points: typeof benchmarkPoints = []
      try {
        points = await marketData.benchmarkHistory(symbol, from, to, controller.signal)
      } catch {
        // A failed provider request can be retried while this benchmark is selected.
      }
      if (!alive) return
      if (points.length >= 2) {
        reusableBenchmark.current = { key: requestKey, at: Date.now(), points }
        setBenchmarkPoints(points)
        if (benchmarkId === 'nifty-50') setNiftyPoints(points)
        setBenchmarkError(false)
        setBenchmarkLoading(false)
      } else if (attempt < 2) {
        retryTimer = setTimeout(() => { void load(attempt + 1) }, attempt === 0 ? 600 : 1500)
      } else {
        reusableBenchmark.current = null
        setBenchmarkPoints([])
        setBenchmarkError(true)
        setBenchmarkLoading(false)
      }
    }
    void load(0)
    return () => {
      alive = false
      controller.abort()
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [backcastDays, backcastKey, benchmarkReload, selectedBenchmark.symbol, settings.allowExternalData])

  const periodAvailability = useMemo(() => {
    const now = Date.now()
    return Object.fromEntries(COMPARISON_PERIODS.map(({ id }) => [id, periodAvailable(analyticsHistory, id, now)])) as Record<ComparisonPeriod, boolean>
  }, [analyticsHistory])
  const activePeriod = periodAvailability[comparisonPeriod] ? comparisonPeriod : 'all'
  const periodHistory = useMemo(() => historyForPeriod(analyticsHistory, activePeriod, Date.now()), [analyticsHistory, activePeriod])

  const benchmarkSeries = useMemo<BenchmarkPoint[]>(() => {
    const analyticsHistory = periodHistory
    if (analyticsHistory.length < 2) return []
    const observedDate = (at: number) => new Date(at + 5.5 * 3600000).toISOString().slice(0, 10)
    const benchmarkCloses = new Map(benchmarkPoints.map((point) => [point.date, point.close]))
    const sharedStart = analyticsHistory.findIndex((point) => benchmarkCloses.has(observedDate(point.at)))
    const history = sharedStart > 0 ? analyticsHistory.slice(sharedStart) : analyticsHistory
    const firstPortfolio = history[0].value
    const firstBenchmark = benchmarkCloses.get(observedDate(history[0].at))
    return history.map((point) => {
      const matching = benchmarkCloses.get(observedDate(point.at))
      return {
        ts: point.at,
        portfolio: firstPortfolio > 0 ? ((point.value / firstPortfolio) - 1) * 100 : 0,
        benchmark: firstBenchmark && matching ? ((matching / firstBenchmark) - 1) * 100 : undefined,
      }
    })
  }, [periodHistory, benchmarkPoints])
  const latestPortfolioPoint = benchmarkSeries[benchmarkSeries.length - 1]
  const benchmarkLatest = [...benchmarkSeries].reverse().find((point) => point.benchmark != null) ?? latestPortfolioPoint
  // The headline, its dates and its day count all end on the last day both have a price.
  const comparedSeries = useMemo(() => benchmarkLatest ? benchmarkSeries.slice(0, benchmarkSeries.indexOf(benchmarkLatest) + 1) : benchmarkSeries, [benchmarkSeries, benchmarkLatest])


  if (snapshot.positions.length === 0) {
    return (
      <PortfolioWelcome variant="insights" onRequestImport={onRequestImport} />
    )
  }

  const hide = settings.hideValues
  const mask = (value: string) => privateValue(value, hide)
  const value = (amount: number) => mask(formatCurrency(amount))
  const hasDailyData = contributionColumns.tailwinds.length > 0 || contributionColumns.headwinds.length > 0
  const moverDisplay = <div className="seg" aria-label="Mover display"><button type="button" onClick={() => setContributionDisplay('price')} aria-pressed={contributionDisplay === 'price'}>Price Δ</button><button type="button" onClick={() => setContributionDisplay('percent')} aria-pressed={contributionDisplay === 'percent'}>% Δ</button></div>
  const mover = (item: ContributionBarItem) => ({
    id: item.id, label: item.label, name: item.name, size: item.width,
    text: contributionDisplay === 'percent' ? formatPercent(item.metric) : signedCurrency(item.metric),
  })
  const comparisonLoading = settings.allowExternalData && (benchmarkLoading || backcastLoading)
  const comparisonTitle = selectedBenchmark.unavailableReason ?? (!settings.allowExternalData
    ? 'Market data paused'
    : comparisonLoading ? 'Building your comparison' : 'Historical comparison unavailable')
  const comparisonDescription = selectedBenchmark.unavailableReason ? 'Choose another benchmark to start a comparison.'
    : !settings.allowExternalData ? 'Market data is paused because this workspace changed in another tab. Reload to continue.'
      : comparisonLoading ? 'Loading past prices for your holdings and the index.'
        : trackedAvailable ? 'Tracked balances include account changes and cash flows. Investment returns need historical prices or dated transactions.'
          : 'Historical closes could not be loaded for this comparison.'
  const comparisonFailure = selectedBenchmark.unavailableReason || !settings.allowExternalData || comparisonLoading || !(benchmarkError || backcastError) ? null
    : benchmarkError ? `Could not load ${selectedBenchmark.label} history.` : 'Historical portfolio prices are unavailable.'
  const comparisonNote = selectedBenchmark.unavailableReason ?? (!settings.allowExternalData ? 'Market data paused'
    : comparisonLoading ? 'Loading past prices…'
      : backcast ? `Prices cover ${mask(`${backcast.coveragePct.toFixed(0)}%`)} of value` : null)
  const retryComparison = () => {
    if (backcastError) retryBackcast()
    if (benchmarkError) setBenchmarkReload((count) => count + 1)
  }
  const exposureSectors = withOtherSectors(snapshot.sectors)
  const dataLabels = portfolioDataLabels(snapshot)
  const sessionDate = snapshot.dailyChangeDate
    ? dateFormatter({ day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(`${snapshot.dailyChangeDate}T00:00:00+05:30`))
    : null
  const summaryPnlTone = gainTone(snapshot.pnl)
  const sessionDirection = hide || dataLabels.sessionValue == null || dataLabels.sessionValue === 0 ? '' : dataLabels.sessionValue > 0 ? 'up' : 'down'

  return (
    <div className="insights-page">
      <div className="page-head insights-heading enter">
        <div>
          <h1 className="page-title">Insights</h1>
        </div>
        <p className="page-sub">Movement, risk and exposure across your holdings.</p>
      </div>

      {!snapshot.valuationComplete && <p className="insights-valuation-notice" role="status">{snapshot.unpricedCount} holding{snapshot.unpricedCount === 1 ? '' : 's'} unpriced. Values and P&L cover {snapshot.pricedCount} priced holdings; incomplete values are excluded from tracked history.</p>}

      <div ref={summaryRef} className="insights-overview-summary enter d1">
        <section className="insights-portfolio-summary" aria-label="Portfolio summary">
          <div className={`insights-summary-metrics${snapshot.valuationComplete ? '' : ' insights-summary-metrics--partial'}`} tabIndex={0} role="group" aria-label="Portfolio values">
          <div className="insights-summary-current">
            <span className="score-label">Current value</span>
            <div className="insights-summary-reading"><strong>{snapshot.pricedCount ? value(snapshot.currentValue) : 'Unpriced'}</strong></div>
          </div>
          <button type="button" id="session-kpi" className={`insights-summary-session${sessionExpanded ? ' is-open' : ''}`} onClick={() => setSessionExpanded((open) => !open)} aria-expanded={sessionExpanded} aria-controls="session-detail">
            <span className="insights-summary-session-label"><span>Session move</span><i className="insights-summary-chevron" aria-hidden="true" /></span>
            <span className="insights-summary-reading">
              <strong className={sessionDirection}>{mask(dataLabels.sessionValue == null ? 'Unavailable' : signedCurrency(dataLabels.sessionValue))}</strong>
              <span className={`hint${snapshot.dailyChangePct != null && sessionDirection ? ` ${sessionDirection}` : ''}`}>{hide ? 'Values hidden' : snapshot.dailyChangePct != null ? formatPercent(snapshot.dailyChangePct) : dataLabels.sessionValue == null ? 'Awaiting updates' : 'Reported change'}</span>
            </span>
          </button>
          <div className="insights-summary-invested">
            <span className="score-label">Invested</span>
            <div className="insights-summary-reading"><strong>{value(snapshot.invested)}</strong></div>
          </div>
          <div className="insights-summary-pnl">
            <span className="score-label">{snapshot.valuationComplete ? 'Unrealized P&L' : 'Priced holdings P&L'}</span>
            <div className="insights-summary-reading">
              <strong className={!hide && snapshot.pricedCount ? summaryPnlTone : ''}>{snapshot.pricedCount ? mask(signedCurrency(snapshot.pnl)) : 'Unpriced'}</strong>
              <small className={!hide && snapshot.pricedCount ? summaryPnlTone : ''}>{snapshot.pricedCount ? mask(formatPercent(snapshot.pnlPct)) : 'Unavailable'}{!snapshot.valuationComplete && <span> on priced cost</span>}</small>
            </div>
          </div>
          </div>
          <div className="insights-summary-context">
            {hide ? 'Session details hidden' : <><span>{dataLabels.isPartialSession ? 'Partial session' : 'Session'}{sessionDate && <> · {sessionDate}</>}</span><span>{dataLabels.coverageLabel}</span></>}
          </div>
        </section>
        {sessionExpanded && <div className="insights-summary-detail" id="session-detail" role="region" aria-labelledby="session-kpi">
          {hide ? <HiddenValuesState /> : <SessionContributors snapshot={snapshot} formatValue={value} compact />}
        </div>}
      </div>

      <div className="insight-grid enter d2">
        <PortfolioHealth snapshot={snapshot} spans={backcast?.spans} nifty={niftyPoints} historyLoading={backcastLoading || benchmarkLoading} allowExternalData={settings.allowExternalData} hideValues={hide} />

        <section className="panel insight-panel insight-panel--wide insight-panel--benchmark chart-open">
          <div className="performance-panel-header"><span className="panel-title">Market comparison</span>
            <div className="comparison-controls">
              {!hide && benchmarkSeries.length >= 2 && Object.values(periodAvailability).filter(Boolean).length > 1
                && <ComparisonPeriodSwitch period={activePeriod} available={periodAvailability} onChange={setComparisonPeriod} />}
              <details className="benchmark-menu">
                <summary aria-label={`Compare with ${selectedBenchmark.label}. Choose a benchmark`}>
                  <span>vs</span>{' '}
                  <strong>{selectedBenchmark.label}</strong>
                  <i aria-hidden="true" />
                </summary>
                <div className="benchmark-menu-popover">
                  {(['India', 'Global'] as const).map((region) => (
                    <div className="benchmark-menu-group" key={region}>
                      <span>{region}</span>
                      {BENCHMARKS.filter((item) => item.region === region).map((item) => (
                        <button
                          type="button"
                          className={item.id === benchmarkId ? 'is-selected' : ''}
                          aria-current={item.id === benchmarkId ? 'true' : undefined}
                          key={item.id}
                          onClick={(event) => {
                            setBenchmarkId(item.id)
                            event.currentTarget.closest('details')?.removeAttribute('open')
                          }}
                        >
                          <span>{item.label}</span>
                          <small>{item.unavailableReason ? 'Unavailable' : item.id === benchmarkId ? 'Selected' : ''}</small>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </details>
            </div>
          </div>
          <div className="performance-comparison">
          {hide ? <HiddenValuesState /> : <>
          {benchmarkSeries.length >= 2 && benchmarkLatest && <MarketComparisonSummary
            portfolio={benchmarkLatest.portfolio}
            benchmark={benchmarkLatest.benchmark ?? null}
            benchmarkLabel={selectedBenchmark.label}
            points={comparedSeries}
          />}
          <div className="insight-chart insight-chart--benchmark">
            {benchmarkSeries.length >= 2 ? (
              <BenchmarkChart key={`${benchmarkId}-${activePeriod}`} series={benchmarkSeries} benchmarkLabel={selectedBenchmark.label} />
            ) : <div className="chart-empty chart-empty--tracking"><ComparisonSketch loading={comparisonLoading} /><strong>{comparisonTitle}</strong><span>{comparisonFailure && <>{comparisonFailure}{trackedAvailable && ' '}</>}{(!comparisonFailure || trackedAvailable) && comparisonDescription}</span>{comparisonFailure && <button type="button" className="benchmark-retry" onClick={retryComparison}>Retry</button>}</div>}
          </div>
          {benchmarkSeries.length >= 2 && <span className="hint insight-chart-footnote">Today’s holdings at past prices, not your P&amp;L{comparisonFailure ? <> · {comparisonFailure} <button type="button" className="benchmark-retry" onClick={retryComparison}>Retry</button></> : comparisonNote && <> · {comparisonNote}</>}</span>}
          </>}
          </div>
        </section>

        <section className="panel insight-panel insight-panel--wide insight-panel--risk">
          <PortfolioRiskChecks history={backcastHistory} hideValues={hide} pricedCount={snapshot.positions.filter((position) => effectivePrice(position, snapshot.quotes) != null).length} loading={backcastLoading}
            coverage={backcastCoverage(backcast)} />
        </section>

        <section className="panel insight-panel insight-panel--half insight-panel--exposure">
          <div className="panel-head"><div className="panel-head-titles"><span className="panel-title">Exposure mix</span></div></div>
          {hide ? <HiddenValuesState /> : <ExposureCards sectors={exposureSectors} positions={snapshot.positions} quotes={snapshot.quotes} allowExternalData={settings.allowExternalData} formatValue={value} />}
        </section>

        <section className="panel insight-panel insight-panel--half insight-panel--movers" aria-label="What moved your portfolio">
          <div className="panel-head market-contribution-head"><div className="panel-head-titles"><span className="panel-title">What moved your portfolio</span></div><div className="performance-controls contribution-period-control"><label><span className="sr-only">Period</span><select aria-label="Return contribution period" value={contributionRange} onChange={(event) => selectContributionRange(event.target.value as ContributionRange)}><option value="today">Today</option><option value="month">This month</option><option value="year">This year</option><option value="custom">Custom</option></select></label>{contributionRange === 'custom' && <label className="contribution-date-control"><span>From</span><input type="date" aria-label="Contribution start date" min="1900-01-01" max={today} value={customFrom} onChange={(event) => changeCustomStart(event.currentTarget)} onBlur={(event) => applyCustomStart(event.currentTarget.value)} /></label>}</div></div>
          {appliedRange !== 'today'
            ? hide ? <HiddenValuesState /> : <HoldingMarketMoves positions={snapshot.positions} quotes={snapshot.quotes} range={appliedRange} customFrom={appliedContribution.from} allowExternalData={settings.allowExternalData} />
            : <div className="today-moves">
              {!hide && hasDailyData
                ? <MoverCards gainers={contributionColumns.tailwinds.map(mover)} losers={contributionColumns.headwinds.map(mover)} summary={{ gainers: 'Biggest rise in price.', losers: 'Biggest fall in price.' }} aside={moverDisplay} />
                : <>{moverDisplay}{hide ? <HiddenValuesState /> : <div className="chart-empty contributor-empty">{settings.allowExternalData ? 'No price changes reported for this measure. Refresh quotes to try again.' : 'Market data is paused because this workspace changed in another tab. Reload to continue.'}</div>}</>}
              {!hide && <p className="hint">{dataLabels.sessionLabel} · {dataLabels.coverageLabel}</p>}
            </div>}
        </section>
      </div>
    </div>
  )
}

const formatReturn = (amount: number) => signedPercent(amount, 1)

/** Its inputs change with new closes, not with every price update, so the chart is not redrawn in between. */
const BenchmarkChart = memo(function BenchmarkChart({ series, benchmarkLabel }: { series: BenchmarkPoint[]; benchmarkLabel: string }) {
  const rows = useMemo(() => series.map((item) => ({ at: item.ts, portfolio: item.portfolio, benchmark: item.benchmark })), [series])
  const lines = useMemo(() => [
    { key: 'portfolio', label: 'Your holdings', color: 'var(--chart-portfolio)' },
    { key: 'benchmark', label: benchmarkLabel, color: 'var(--chart-benchmark)', connectGaps: true },
  ], [benchmarkLabel])
  return <InteractiveTrendChart
    rows={rows}
    lines={lines}
    valueFormatter={formatReturn}
    differenceFormatter={signedPoints}
    differenceLabel="Return gap"
    yAxisLabel="Return (%)"
    includeZero
    appearance="insight"
    fitAll
    showArea={false}
    shadeGap
    endTags
  />
})

const MAX_SECTORS = 10

/** Small sectors past the limit are added up, so the shares always cover the whole portfolio. */
function withOtherSectors(sectors: SectorAllocation[]): SectorAllocation[] {
  if (sectors.length <= MAX_SECTORS) return sectors
  const rest = sectors.slice(MAX_SECTORS - 1)
  const sum = (key: 'value' | 'weight' | 'count') => rest.reduce((total, sector) => total + sector[key], 0)
  return [...sectors.slice(0, MAX_SECTORS - 1), { label: 'Other sectors', value: sum('value'), weight: sum('weight'), count: sum('count'), type: 'mixed' }]
}
