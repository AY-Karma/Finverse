import { memo, useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { dateFormatter } from '../formatters'
import './twoLineChart.css'

export interface LinePoint { ts: number; main: number; other: number }

const WIDTH = 1000
const HEIGHT = 200
/** Room one name and its value need, as a share of the chart's height. */
const LABEL = .23

/** Closes are dated by the Indian market day, wherever the app is opened. */
const dayFormatter = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** Keeps two names beside their lines without covering each other or leaving the chart. */
export function labelPlaces(main: number, other: number): [number, number] {
  const apart = Math.abs(main - other)
  const middle = Math.min(1 - LABEL, Math.max(LABEL, (main + other) / 2))
  const inside = (y: number) => Math.min(1 - LABEL / 2, Math.max(LABEL / 2, y))
  if (apart >= LABEL) return [inside(main), inside(other)]
  return main <= other ? [middle - LABEL / 2, middle + LABEL / 2] : [middle + LABEL / 2, middle - LABEL / 2]
}

/** Two lines named at their ends, so there is no key, scale or grid. On a touched day the same names show that day's figures. */
export const TwoLineChart = memo(function TwoLineChart({ points, label, names, longNames = names, format, fromZero = false, since }: {
  points: LinePoint[]
  label: string
  /** Beside the lines; without a second name only the first line is drawn. */
  names: [string, string | null]
  /** For screen readers, when the names beside the lines are shortened. */
  longNames?: [string, string | null]
  format: (value: number) => string
  /** Returns start at zero, which then gets a hairline. */
  fromZero?: boolean
  /** Said before the first date, such as the change since then. */
  since?: ReactNode
}) {
  const [active, setActive] = useState<number | null>(null)
  const both = names[1] != null
  const { xs, y, lines } = useMemo(() => {
    const values = points.flatMap((point) => both ? [point.main, point.other] : [point.main])
    if (fromZero) values.push(0)
    const low = values.reduce((least, value) => Math.min(least, value)), high = values.reduce((most, value) => Math.max(most, value))
    const start = points[0].ts, span = points[points.length - 1].ts - start || 1
    const xs = points.map((point) => (point.ts - start) / span)
    const y = (value: number) => high === low ? .5 : (high - value) / (high - low)
    const path = (key: 'main' | 'other') => points.map((point, index) => `${index ? 'L' : 'M'}${(xs[index] * WIDTH).toFixed(1)},${(y(point[key]) * HEIGHT).toFixed(1)}`).join(' ')
    return { xs, y, lines: { main: path('main'), other: both ? path('other') : null } }
  }, [points, both, fromZero])

  const last = points.length - 1
  const shown = active ?? last
  const day = points[shown]
  const [mainAt, otherAt] = labelPlaces(y(points[last].main), both ? y(points[last].other) : 2)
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
  const reading = `${dayFormatter.format(day.ts)}: ${longNames[0]} ${format(day.main)}${both ? `, ${longNames[1]} ${format(day.other)}` : ''}`

  return <div className="versus-chart">
    <div className="versus-plot" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={last} aria-valuenow={shown} aria-valuetext={reading}
      onPointerDown={pick} onPointerMove={pick} onPointerLeave={() => setActive(null)} onPointerCancel={() => setActive(null)} onKeyDown={step} onBlur={() => setActive(null)}>
      {fromZero && <i className="versus-start" style={{ top: `${y(0) * 100}%` }} />}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        {lines.other && <path className="versus-line versus-line--quiet" d={lines.other} />}
        <path className="versus-line" d={lines.main} />
      </svg>
      {active != null && <i className="versus-cursor" style={{ left: `${xs[shown] * 100}%` }} />}
      {both && <i className="versus-dot versus-dot--quiet" style={{ left: `${xs[shown] * 100}%`, top: `${y(day.other) * 100}%` }} />}
      <i className="versus-dot" style={{ left: `${xs[shown] * 100}%`, top: `${y(day.main) * 100}%` }} />
    </div>
    <dl className="versus-names">
      <div style={{ top: `${mainAt * 100}%` }}><dt>{names[0]}</dt><dd>{format(day.main)}</dd></div>
      {both && <div className="versus-name--quiet" style={{ top: `${otherAt * 100}%` }}><dt>{names[1]}</dt><dd>{format(day.other)}</dd></div>}
    </dl>
    <div className="versus-days">{active == null
      ? <><span>{since}{dayFormatter.format(points[0].ts)}</span><span>{dayFormatter.format(points[last].ts)}</span></>
      : <span className="versus-day" style={{ left: `${xs[shown] * 100}%`, transform: `translateX(-${xs[shown] * 100}%)` }}>{dayFormatter.format(day.ts)}</span>}</div>
  </div>
})
