import type { ReactNode } from 'react'
import { COMPARISON_PERIODS, describeComparison, type ComparisonPeriod } from '../marketComparison'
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
export function ComparisonVerdict({ compared, benchmarkLabel, children }: {
  compared: { portfolio: number; benchmark: number } | null
  benchmarkLabel: string
  children: ReactNode
}) {
  const verdict = compared && describeComparison(compared.portfolio, compared.benchmark, benchmarkLabel)
  return (
    <div className="comparison-verdict">
      {verdict && <strong className={verdict.tone || undefined}>{verdict.points ?? 'Level'}</strong>}
      <span>{!verdict ? 'Compared with' : verdict.points ? verdict.tone === 'up' ? 'ahead of' : 'behind' : 'with'}</span>
      {children}
    </div>
  )
}
