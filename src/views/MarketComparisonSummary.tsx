import { memo, useMemo, type ReactNode } from 'react'
import { COMPARISON_PERIODS, describeComparison, type ComparisonPeriod } from '../marketComparison'
import { signedPercent } from '../valuation'
import { TwoLineChart } from './TwoLineChart'
import './marketComparison.css'

export interface ComparedDay { ts: number; portfolio: number; benchmark: number }

export function ComparisonPeriodSwitch({ period, available, onChange }: {
  period: ComparisonPeriod
  available: Record<ComparisonPeriod, boolean>
  onChange: (period: ComparisonPeriod) => void
}) {
  return (
    <div className="seg seg--plain comparison-periods" role="group" aria-label="Comparison period">
      {COMPARISON_PERIODS.filter(({ id }) => available[id]).map(({ id, label }) => (
        <button type="button" key={id} aria-pressed={period === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  )
}

/** The answer as one sentence that ends in the index picker, so what is compared is said once and changed where it is read. */
export function ComparisonVerdict({ compared, benchmarkLabel, children }: {
  compared: ComparedDay | null
  benchmarkLabel: string
  children: ReactNode
}) {
  const verdict = compared && describeComparison(compared.portfolio, compared.benchmark, benchmarkLabel)
  return (
    <div className="chart-answer comparison-verdict">
      {verdict && <strong className={verdict.tone || undefined}>{verdict.points ?? 'Level'}</strong>}
      <span>{!verdict ? 'Compared with' : verdict.points ? verdict.tone === 'up' ? 'ahead of' : 'behind' : 'with'}</span>
      {children}
    </div>
  )
}

/** Rounded first, so a tiny fall reads 0.0% rather than −0.0%. */
const returnText = (value: number) => signedPercent(Math.round(value * 10) / 10 || 0, 1)

/** The name beside a line has little room, and the full one is in the sentence above. */
export function shortIndexName(label: string): string {
  if (label.length <= 8) return label
  return label.startsWith('NIFTY') ? 'NIFTY' : label.split(' ').slice(-1)[0]
}

/** Its inputs change with new closes, not with every price update, so the chart is not redrawn in between. */
export const ComparisonChart = memo(function ComparisonChart({ points, benchmarkLabel }: { points: ComparedDay[]; benchmarkLabel: string }) {
  const lines = useMemo(() => points.map(({ ts, portfolio, benchmark }) => ({ ts, main: portfolio, other: benchmark })), [points])
  return <TwoLineChart points={lines} label={`Your holdings and ${benchmarkLabel}, by day`} names={['You', shortIndexName(benchmarkLabel)]} longNames={['your holdings', benchmarkLabel]} format={returnText} fromZero />
})
