import type { CSSProperties } from 'react'
import { COMPARISON_PERIODS, comparisonScale, daysAhead, describeComparison, describeMovement, type ComparisonPeriod } from '../marketComparison'
import { dateFormatter } from '../formatters'
import './marketComparison.css'

export function ComparisonPeriodSwitch({ period, available, onChange }: {
  period: ComparisonPeriod
  available: Record<ComparisonPeriod, boolean>
  onChange: (period: ComparisonPeriod) => void
}) {
  return (
    <div className="seg comparison-periods" role="group" aria-label="Comparison period">
      {COMPARISON_PERIODS.filter(({ id }) => available[id]).map(({ id, label }) => (
        <button type="button" key={id} aria-pressed={period === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  )
}

/** One return as a bar from zero. Both rows share a scale, so the longer bar is the bigger move. */
function ReturnBar({ kind, label, value, scale }: {
  kind: 'portfolio' | 'benchmark'
  label: string
  value: number | null
  scale: ReturnType<typeof comparisonScale>
}) {
  const movement = value == null ? null : describeMovement(value)
  const bar = value == null ? null : scale(value)
  return (
    <div className={`comparison-metric comparison-metric--${kind}`}>
      <span className="comparison-name"><i aria-hidden="true" />{label}</span>
      <span className="comparison-track" aria-hidden="true" style={{ '--zero': `${scale(0).start}%` } as CSSProperties}>
        {bar && <i className={value! < 0 ? 'is-negative' : undefined} style={{ left: `${bar.start}%`, width: `${bar.size}%` }} />}
      </span>
      <strong>{movement ? movement.verb === 'was flat' ? 'was flat' : `${movement.verb} ${movement.amount}` : '—'}</strong>
    </div>
  )
}

/** The outcome first in plain words, then both returns behind it, over the chart's window. */
export function MarketComparisonSummary({ portfolio, benchmark, benchmarkLabel, points }: {
  portfolio: number
  benchmark: number | null
  benchmarkLabel: string
  points: { ts: number; portfolio: number; benchmark?: number }[]
}) {
  const verdict = benchmark == null ? null : describeComparison(portfolio, benchmark, benchmarkLabel)
  const result = !verdict ? '—' : verdict.points ? `${verdict.points} ${verdict.tone === 'up' ? 'ahead' : 'behind'}` : 'In line'
  const scale = comparisonScale(portfolio, benchmark ?? 0)
  const ahead = daysAhead(points)
  const date = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <div className="comparison-answer">
      <div className="comparison-metric--result">
        <strong className={verdict?.tone || undefined}>{result}</strong>
        <small>{verdict?.text ?? `Waiting for ${benchmarkLabel}`}</small>
        <span className="comparison-window">
          <span>{date.format(points[0].ts)} – {date.format(points[points.length - 1].ts)}</span>
          {ahead.total > 0 && <span>Ahead on {ahead.count} of {ahead.total} days</span>}
        </span>
      </div>
      <div className="comparison-bars">
        <ReturnBar kind="portfolio" label="Your holdings" value={portfolio} scale={scale} />
        <ReturnBar kind="benchmark" label={benchmarkLabel} value={benchmark} scale={scale} />
      </div>
    </div>
  )
}
