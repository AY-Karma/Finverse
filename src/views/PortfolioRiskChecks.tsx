import { useMemo, useState } from 'react'
import { calculatePortfolioRisk } from '../portfolioRisk'
import type { PortfolioBackcastHistory } from '../portfolioBackcast'
import { dateFormatter, numberFormatter } from '../formatters'
import { privateValue } from '../privacy'
import { signedPercent } from '../valuation'
import { RiskHelp } from './RiskHelp'
import './portfolioRiskChecks.css'

/** Disclosure for a backcast that could only price some holdings; null when every holding is covered. */
export function backcastCoverage(backcast: { holdingsIncluded: number; holdingsTotal: number; coveragePct: number } | null | undefined): string | null {
  return backcast && backcast.holdingsIncluded < backcast.holdingsTotal
    ? `History covers ${backcast.holdingsIncluded} of ${backcast.holdingsTotal} holdings · ${backcast.coveragePct.toFixed(0)}% of priced INR value.`
    : null
}

export function PortfolioRiskChecks({ history, hideValues, pricedCount, loading, coverage }: {
  history: PortfolioBackcastHistory['points']
  hideValues: boolean
  pricedCount: number
  loading: boolean
  coverage: string | null
}) {
  const risk = useMemo(() => calculatePortfolioRisk(history), [history])
  return <section className="portfolio-risk-checks" aria-label="Portfolio risk checks">
    <div className="panel-head"><div className="panel-head-titles"><span className="panel-title">Portfolio risk checks</span></div></div>
    {history.length >= 2 && pricedCount > 0 ? <RiskProfile risk={risk} history={history} hideValues={hideValues}
      historyStart={history[0].at} historyEnd={history[history.length - 1].at} coverage={coverage} />
      : <div className="chart-empty">{pricedCount === 0 ? 'Current prices are unavailable. Risk checks need priced holdings.' : loading ? 'Historical prices are loading to build your risk profile.' : 'Historical risk is unavailable. Tracked balance changes include account changes and cash flows.'}</div>}
  </section>
}

type RiskStatus = 'lower' | 'watch' | 'high'

function riskStatus(value: number, watchAt: number, highAt: number): RiskStatus {
  if (value >= highAt) return 'high'
  if (value >= watchAt) return 'watch'
  return 'lower'
}

function RiskProfile({ risk, history, hideValues, coverage, historyStart, historyEnd }: { risk: ReturnType<typeof calculatePortfolioRisk>; history: PortfolioBackcastHistory['points']; hideValues: boolean; coverage: string | null; historyStart: number; historyEnd: number }) {
  const [openDefinition, setOpenDefinition] = useState<string | null>(null)
  const { current, volatility } = risk
  const mask = (text: string) => privateValue(text, hideValues)
  const amount = (value: number) => mask(numberFormatter({ style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value))
  const date = (at: number) => dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(at)
  const longestEarlier = Math.max(0, ...risk.belowPeakSpells.filter((spell) => !spell.open).map((spell) => spell.days))
  const historyBasis = "Today's holdings at past prices. Uses every historical observation."
  const riskRows = [
    {
      id: 'below-high',
      label: 'Current drop from peak',
      value: Math.abs(current),
      summary: 'Below your highest value so far.',
      watchAt: 10,
      highAt: 20,
      formula: 'Value = (latest high - latest value) ÷ latest high × 100.',
      definition: 'Compares the latest value with the highest value reached before it. 0% means it is back at that high.',
      basis: historyBasis,
    },
    {
      id: 'yearly-movement',
      label: 'Yearly swings',
      value: volatility,
      summary: volatility == null ? 'Daily closes are required for a yearly estimate.' : 'Typical size of ups and downs in a year.',
      watchAt: 15,
      highAt: 25,
      formula: 'Value = daily return standard deviation × √252 × 100.',
      definition: 'Estimates the size of return swings. Gains and losses both count; this is not a loss probability.',
      basis: "Today's holdings at past prices. Longer gaps and the latest app valuation are excluded.",
    },
    {
      id: 'time-below-peak',
      label: 'Time below peak',
      value: risk.daysBelowPeak,
      summary: risk.daysBelowPeak !== 0 ? 'Since your last high.' : current < 0 ? 'Below peak since today.' : 'Latest value is at its observed peak.',
      unit: ' days',
      watchAt: 30,
      highAt: 90,
      reading: risk.daysBelowPeak == null ? 'Unavailable' : risk.daysBelowPeak === 0 && current < 0 ? 'Less than 1 day' : `${risk.daysBelowPeak} ${risk.daysBelowPeak === 1 ? 'day' : 'days'}`,
      formula: 'Value = latest observation date − most recent peak date, in calendar days.',
      definition: 'Shows how long the latest value has been below its high within the loaded history. Equal highs reset the date; recovery shows 0 days. Earlier unseen peaks are not included.',
      basis: `${historyBasis} The steps climb through the time since the peak and change colour at 30 and 90 days.`,
    },
    {
      id: 'down-sessions',
      label: 'Down sessions',
      value: risk.downSessionPct,
      reading: `${risk.downSessions} of ${risk.observedSessions}`,
      detail: risk.downSessionPct == null ? undefined : `${risk.downSessionPct.toFixed(1)}%`,
      summary: 'Market days your holdings closed lower.',
      watchAt: 45,
      highAt: 55,
      formula: 'Share = falling close changes ÷ all eligible close changes × 100.',
      definition: 'Counts falls between consecutive market closes. Gains and flat sessions stay in the total. Missing-session gaps and the current live valuation are excluded. This is observed frequency, not a forecast.',
      basis: "Today's holdings at past prices. Uses eligible close changes within the loaded history. Each tile is one market day, oldest first; a stronger colour is a bigger move.",
    },
  ].map((row) => ({
    ...row,
    status: row.value == null ? null : riskStatus(row.value, row.watchAt, row.highAt),
  }))

  return (
    <div className="risk-profile">
      <div className="risk-bars">
        {riskRows.map((row) => {
          const tooltipId = `risk-definition-${row.id}`
          const isOpen = openDefinition === row.id
          const statusLabel = row.status == null ? 'Unavailable' : row.status === 'lower' ? 'Good' : row.status === 'watch' ? 'To watch' : 'High'
          const displayedStatus = hideValues || row.status == null ? 'hidden' : row.status
          const reading = row.value == null ? 'Unavailable' : row.reading ?? `${row.value.toFixed(1)}%`
          const unit = row.unit ?? '%'
          return (
            <article className={`risk-bar risk-bar--${displayedStatus}`} key={row.id} data-risk={row.id}>
              <div className="risk-bar-head">
                <span className="risk-label">
                  {row.label}
                  <RiskHelp id={tooltipId} label={row.label} open={isOpen} onOpenChange={open => setOpenDefinition(open ? row.id : null)}>
                    <strong>{row.label}</strong>
                    <span>{row.definition}</span>
                    <span><b>Formula</b> {row.formula}</span>
                    <span><b>App guide</b> Good below {row.watchAt}{unit} · To watch from {row.watchAt}{unit} · High from {row.highAt}{unit}</span>
                    <small>{row.basis} App-defined screening bands.</small>
                  </RiskHelp>
                </span>
                <span className={`risk-status risk-status--${displayedStatus}`}>{hideValues ? 'Hidden' : statusLabel}</span>
                <div className="risk-reading">
                  <strong>{mask(row.value == null ? '—' : reading)}</strong>
                  {!hideValues && row.detail && <span className="risk-observation">{row.detail}</span>}
                </div>
                {!hideValues && <p className="risk-summary">{row.summary}</p>}
              </div>

              {row.id === 'below-high' && <>
                {!hideValues && risk.peakAt != null && risk.peakValue > 0 && <DrawdownChart history={history} peakAt={risk.peakAt} peakValue={risk.peakValue} />}
                <dl className="risk-facts risk-calculation" aria-label="Current drop calculation">
                  <div><dt>Peak value</dt><dd>{amount(risk.peakValue)}</dd></div>
                  <div className={!hideValues && risk.peakValue > risk.currentValue ? 'risk-calculation-result--loss' : undefined}><dt>Below peak</dt><dd>{amount(risk.peakValue - risk.currentValue)}</dd></div>
                  <div><dt>Latest value</dt><dd>{amount(risk.currentValue)}</dd></div>
                </dl>
              </>}

              {row.id === 'yearly-movement' && !hideValues && volatility != null && <DailyReturnSpread returns={risk.dailyReturns} />}

              {row.id === 'time-below-peak' && <>
                {!hideValues && risk.daysBelowPeak != null && <WaitSteps days={risk.daysBelowPeak} reading={reading} watchAt={row.watchAt} highAt={row.highAt} />}
                <dl className="risk-facts risk-timeline" aria-label="Time below peak calculation">
                  <div><dt>Last peak</dt><dd>{hideValues ? mask('') : risk.peakAt == null ? 'Unavailable' : <time dateTime={new Date(risk.peakAt).toISOString()}>{date(risk.peakAt)}</time>}</dd></div>
                  {!hideValues && longestEarlier > 0 && <div><dt>Longest before</dt><dd>{longestEarlier} {longestEarlier === 1 ? 'day' : 'days'}</dd></div>}
                  <div><dt>Latest reading</dt><dd>{hideValues ? mask('') : <time dateTime={new Date(historyEnd).toISOString()}>{date(historyEnd)}</time>}</dd></div>
                </dl>
              </>}

              {row.id === 'down-sessions' && !hideValues && risk.observedSessions > 0 && <>
                <SessionTiles sessions={risk.sessions} down={risk.downSessions} />
                <dl className="risk-facts risk-session-split">
                  <div><dt><i className="risk-session-dot risk-session-dot--down" />Lower closes</dt><dd>{risk.downSessions}</dd></div>
                  <div><dt><i className="risk-session-dot" />Higher or flat</dt><dd>{risk.observedSessions - risk.downSessions}</dd></div>
                </dl>
              </>}
            </article>
          )
        })}
      </div>
      {!hideValues && coverage && <small className="risk-calculation-basis">{coverage}</small>}
      {!hideValues && <small className="risk-history-basis">Current holdings at past prices · {date(historyStart)} to {date(historyEnd)}</small>}
    </div>
  )
}

function DrawdownChart({ history, peakAt, peakValue }: {
  history: PortfolioBackcastHistory['points']
  peakAt: number
  peakValue: number
}) {
  const points = history.filter(point => point.at >= peakAt)
  const latest = points[points.length - 1]
  if (!latest) return null
  const floor = Math.min(...points.map(point => point.value))
  const range = Math.max(peakValue - floor, peakValue * .01)
  const duration = latest.at - peakAt
  const coordinates = points.map(point => ({
    x: duration > 0 ? 2 + (point.at - peakAt) / duration * 472 : 474,
    y: 6 + (peakValue - point.value) / range * 76,
  }))
  const path = coordinates.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ')
  const last = coordinates[coordinates.length - 1]
  const belowPeak = latest.value < peakValue
  return <div className={`risk-drawdown-chart${belowPeak ? ' is-below-peak' : ''}`}>
    <svg viewBox="0 0 480 88" preserveAspectRatio="none" role="img" aria-label="Portfolio value from its last observed peak to the latest reading. The shaded gap shows the drop from that peak.">
      <path className="risk-drawdown-reference" d="M2 6H474" />
      {belowPeak && <path className="risk-drawdown-area" d={`${path} L${last.x} 6 L${coordinates[0].x} 6 Z`} />}
      <path className="risk-drawdown-path" d={path} />
      <path className="risk-drawdown-dot" d={`M${last.x} ${last.y}h.01`} />
    </svg>
  </div>
}

function DailyReturnSpread({ returns }: { returns: number[] }) {
  const recent = returns.slice(-30)
  const best = Math.max(...recent)
  const worst = Math.min(...recent)
  const largest = Math.max(best, -worst, 0.001)
  return <>
    <div className="risk-daily-columns" role="img" aria-label={`Daily percentage changes across the last ${recent.length} eligible sessions. Bars above zero are gains; bars below zero are falls.`}>
      {recent.map((change, index) => <span className="risk-daily-column" key={index} title={signedPercent(change * 100)} aria-hidden="true">
        <i className={change < 0 ? 'is-negative' : change === 0 ? 'is-flat' : ''} style={{ height: `${Math.abs(change) / largest * 50}%`, top: change < 0 ? '50%' : undefined, bottom: change >= 0 ? '50%' : undefined }} />
      </span>)}
    </div>
    <dl className="risk-facts risk-daily-facts">
      <div><dt>Shown</dt><dd>Last {recent.length} days</dd></div>
      <div><dt>Best day</dt><dd>{signedPercent(best * 100)}</dd></div>
      <div><dt>Worst day</dt><dd>{signedPercent(worst * 100)}</dd></div>
    </dl>
  </>
}

const MAX_WAIT_STEPS = 36

/** The current wait as rising steps, each an equal slice of it, coloured by the band it had reached by then. */
function WaitSteps({ days, reading, watchAt, highAt }: { days: number; reading: string; watchAt: number; highAt: number }) {
  const count = Math.max(1, Math.min(days, MAX_WAIT_STEPS))
  return <div className="risk-wait-steps" role="img" aria-label={days === 0 ? 'No full day below the high.' : `${reading} since the last high, shown as rising steps.`}>
    {Array.from({ length: count }, (_, index) => {
      const reached = days * (index + 1) / count
      return <i key={index} className={`is-${riskStatus(reached, watchAt, highAt)}`} style={{ height: days === 0 ? '4px' : `${12 + (index + 1) / count * 88}%` }} />
    })}
  </div>
}

/** One tile per market day, oldest first: colour gives the direction and strength the size of the move. */
function SessionTiles({ sessions, down }: { sessions: { at: number; change: number }[]; down: number }) {
  const moves = sessions.map(({ change }) => Math.abs(change)).sort((left, right) => left - right)
  // A few extreme days would otherwise fade every ordinary one.
  const strong = moves[Math.floor((moves.length - 1) * 0.9)] || 1
  const day = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
  return <div className="risk-session-days" role="img" aria-label={`${down} lower closes and ${sessions.length - down} higher or unchanged closes, one tile per market day`}>
    {sessions.map(({ at, change }) => <i key={at} className={change < 0 ? 'is-down' : undefined} title={`${day.format(at)} · ${signedPercent(change * 100)}`}
      style={{ opacity: Number((0.35 + Math.min(Math.abs(change) / strong, 1) * 0.65).toFixed(2)) }} />)}
  </div>
}
