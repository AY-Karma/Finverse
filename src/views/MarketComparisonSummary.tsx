import type { ReactNode } from 'react'
import { COMPARISON_PERIODS, describeComparison, type ComparisonPeriod } from '../marketComparison'
import { signedPercent } from '../valuation'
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

/** The answer as one sentence that ends in the index picker, so what is compared is said once and changed where it is read. */
export function ComparisonVerdict({ portfolio, benchmark, benchmarkLabel, children }: {
  portfolio: number | null
  benchmark: number | null
  benchmarkLabel: string
  children: ReactNode
}) {
  const verdict = portfolio == null || benchmark == null ? null : describeComparison(portfolio, benchmark, benchmarkLabel)
  return (
    <div className="comparison-verdict">
      {verdict && <strong className={verdict.tone || undefined}>{verdict.points ?? 'Level'}</strong>}
      <span>{!verdict ? 'Compared with' : verdict.points ? verdict.tone === 'up' ? 'ahead of' : 'behind' : 'with'}</span>
      {children}
    </div>
  )
}

/** Rounded first, so a tiny fall reads 0.0% rather than −0.0%. */
const returnText = (value: number) => signedPercent(Math.round(value * 10) / 10 || 0, 1)

/** Names the two lines and carries the only copy of each return. */
export function ComparisonKey({ portfolio, benchmark, benchmarkLabel }: { portfolio: number; benchmark: number | null; benchmarkLabel: string }) {
  return (
    <dl className="comparison-key">
      <div className="comparison-key--portfolio"><dt>Your holdings</dt><dd>{returnText(portfolio)}</dd></div>
      <div className="comparison-key--benchmark"><dt>{benchmarkLabel}</dt><dd>{benchmark == null ? '—' : returnText(benchmark)}</dd></div>
    </dl>
  )
}
