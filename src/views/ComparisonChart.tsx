import { memo, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { dateFormatter } from '../formatters'
import { signedPercent } from '../valuation'

export interface ComparedDay { ts: number; portfolio: number; benchmark: number }

const WIDTH = 1000
const HEIGHT = 200
/** Room one name and its value need, as a share of the chart's height. */
const LABEL = .23

/** Rounded first, so a tiny fall reads 0.0% rather than −0.0%. */
const returnText = (value: number) => signedPercent(Math.round(value * 10) / 10 || 0, 1)
const dayFormatter = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' })

/** The name beside a line has little room, and the full one is in the headline above. */
export function shortIndexName(label: string): string {
  if (label.length <= 8) return label
  return label.startsWith('NIFTY') ? 'NIFTY' : label.split(' ').slice(-1)[0]
}

/** Keeps two names beside their lines without covering each other or leaving the chart. */
export function labelPlaces(mine: number, index: number): [number, number] {
  const apart = Math.abs(mine - index)
  const middle = Math.min(1 - LABEL, Math.max(LABEL, (mine + index) / 2))
  const inside = (y: number) => Math.min(1 - LABEL / 2, Math.max(LABEL / 2, y))
  if (apart >= LABEL) return [inside(mine), inside(index)]
  return mine <= index ? [middle - LABEL / 2, middle + LABEL / 2] : [middle + LABEL / 2, middle - LABEL / 2]
}

/** Two lines named at their ends, so there is no key, scale or grid. On a touched day the same names show that day's returns. */
export const ComparisonChart = memo(function ComparisonChart({ points, benchmarkLabel }: { points: ComparedDay[]; benchmarkLabel: string }) {
  const [active, setActive] = useState<number | null>(null)
  const { xs, y, lines } = useMemo(() => {
    const values = points.flatMap((point) => [point.portfolio, point.benchmark])
    const low = Math.min(0, ...values), high = Math.max(0, ...values)
    const start = points[0].ts, span = points[points.length - 1].ts - start || 1
    const xs = points.map((point) => (point.ts - start) / span)
    const y = (value: number) => high === low ? .5 : (high - value) / (high - low)
    const path = (key: 'portfolio' | 'benchmark') => points.map((point, index) => `${index ? 'L' : 'M'}${(xs[index] * WIDTH).toFixed(1)},${(y(point[key]) * HEIGHT).toFixed(1)}`).join(' ')
    return { xs, y, lines: { portfolio: path('portfolio'), benchmark: path('benchmark') } }
  }, [points])

  const last = points.length - 1
  const shown = active ?? last
  const day = points[shown]
  const [mineAt, indexAt] = labelPlaces(y(points[last].portfolio), y(points[last].benchmark))
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const at = (event.clientX - box.left) / (box.width || 1)
    let nearest = 0
    xs.forEach((x, index) => { if (Math.abs(x - at) < Math.abs(xs[nearest] - at)) nearest = index })
    setActive(nearest)
  }
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowLeft' ? shown - 1 : event.key === 'ArrowRight' ? shown + 1 : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
    if (next == null) return
    event.preventDefault()
    setActive(Math.max(0, Math.min(last, next)))
  }
  const reading = `${dayFormatter.format(day.ts)}: your holdings ${returnText(day.portfolio)}, ${benchmarkLabel} ${returnText(day.benchmark)}`

  return <div className="versus-chart">
    <div className="versus-plot" role="slider" tabIndex={0} aria-label={`Your holdings and ${benchmarkLabel}, by day`} aria-valuemin={0} aria-valuemax={last} aria-valuenow={shown} aria-valuetext={reading}
      onPointerDown={pick} onPointerMove={pick} onPointerLeave={() => setActive(null)} onPointerCancel={() => setActive(null)} onKeyDown={step} onBlur={() => setActive(null)}>
      <i className="versus-start" style={{ top: `${y(0) * 100}%` }} />
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        <path className="versus-line versus-line--index" d={lines.benchmark} />
        <path className="versus-line" d={lines.portfolio} />
      </svg>
      {active != null && <i className="versus-cursor" style={{ left: `${xs[shown] * 100}%` }} />}
      <i className="versus-dot versus-dot--index" style={{ left: `${xs[shown] * 100}%`, top: `${y(day.benchmark) * 100}%` }} />
      <i className="versus-dot" style={{ left: `${xs[shown] * 100}%`, top: `${y(day.portfolio) * 100}%` }} />
    </div>
    <dl className="versus-names">
      <div style={{ top: `${mineAt * 100}%` }}><dt>You</dt><dd>{returnText(day.portfolio)}</dd></div>
      <div className="versus-name--index" style={{ top: `${indexAt * 100}%` }}><dt>{shortIndexName(benchmarkLabel)}</dt><dd>{returnText(day.benchmark)}</dd></div>
    </dl>
    <div className="versus-days">{active == null
      ? <><span>{dayFormatter.format(points[0].ts)}</span><span>{dayFormatter.format(points[last].ts)}</span></>
      : <span className="versus-day" style={{ left: `${xs[shown] * 100}%`, transform: `translateX(-${xs[shown] * 100}%)` }}>{dayFormatter.format(day.ts)}</span>}</div>
  </div>
})
