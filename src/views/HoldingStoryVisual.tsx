import { useId, type CSSProperties } from 'react'
import { formatWhole, numberFormatter } from '../formatters'
import { storyDateRange, storyShortDate, type HoldingStoryContent, type StoryCoverage } from '../holdingStories'
import { formatCurrency, formatPercent } from '../valuation'
import { storyTreemap } from './storyTreemap'
import './holdingStoryVisual.css'

type Content<Kind extends HoldingStoryContent['kind']> = Extract<HoldingStoryContent, { kind: Kind }>

const direction = (value: number) => value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral'
const oneDecimal = (value: number) => numberFormatter({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)
const signedTenths = (value: number) => {
  const text = oneDecimal(Math.abs(value))
  return Number(text) === 0 ? '0.0' : `${value > 0 ? '+' : '−'}${text}`
}

function Method({ children, coverage }: { children: string; coverage?: StoryCoverage }) {
  return <p className="holding-story-method">{children}{coverage && coverage.covered < coverage.total && <span>{coverage.covered} of {coverage.total} holdings covered</span>}</p>
}

function Fact({ label, value, detail, tone = 'neutral' }: { label: string; value: string; detail?: string; tone?: string }) {
  return <div><dt>{label}</dt><dd><strong className={`story-tone--${tone}`}>{value}</strong>{detail && <span>{detail}</span>}</dd></div>
}

/** Places a value series in a 400-wide box with a little room for the line's own thickness. */
function scale(values: number[], count: number, height: number, inset = 14) {
  const low = Math.min(0, ...values), high = Math.max(0, ...values)
  return {
    x: (index: number) => 6 + index / Math.max(1, count - 1) * 388,
    y: (value: number) => inset + (high - value) / (high - low || 1) * (height - inset * 2),
  }
}
const path = (points: { x: number; y: number }[]) => points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')

function VersusVisual({ content }: { content: Content<'versus'> }) {
  const { points, benchmark } = content
  const height = 230
  const { x, y } = scale(points.flatMap((point) => [point.mine, point.index]), points.length, height)
  const mine = points.map((point, index) => ({ x: x(index), y: y(point.mine) }))
  const index = points.map((point, at) => ({ x: x(at), y: y(point.index) }))
  const last = points[points.length - 1]
  return <div className="holding-story holding-story--versus">
    <dl className="versus-legend">
      <div className="versus-you"><dt>Your holdings</dt><dd>{formatPercent(last.mine)}</dd></div>
      <div className="versus-index"><dt>{benchmark}</dt><dd>{formatPercent(last.index)}</dd></div>
    </dl>
    <figure className="holding-line" aria-label={`Your holdings ${formatPercent(last.mine)}, ${benchmark} ${formatPercent(last.index)}, ${storyShortDate(points[0].date)} to ${storyShortDate(last.date)}.`}>
      <svg viewBox={`0 0 400 ${height}`} fill="none" aria-hidden="true" focusable="false">
        <path className="holding-line-zero" d={`M0 ${y(0)}H400`} />
        <path className="versus-gap" d={`${path(mine)} ${path([...index].reverse()).replace('M', 'L')} Z`} />
        <path className="versus-line-index" d={path(index)} pathLength="1" />
        <path className="versus-line-you" d={path(mine)} pathLength="1" />
        <circle className="versus-dot-index" cx={index[index.length - 1].x} cy={index[index.length - 1].y} r="5" />
        <circle className="versus-dot-you" cx={mine[mine.length - 1].x} cy={mine[mine.length - 1].y} r="6" />
      </svg>
      <figcaption><time dateTime={points[0].date}>{storyShortDate(points[0].date)}</time><time dateTime={last.date}>{storyShortDate(last.date)}</time></figcaption>
    </figure>
    <dl className="holding-facts">
      <Fact label={content.gap < 0 ? 'Behind by' : 'Ahead by'} value={`${oneDecimal(Math.abs(content.gap))} points`} tone={direction(content.gap)} />
      <Fact label="Days ahead" value={`${content.daysAhead} of ${content.days}`} />
    </dl>
    <Method coverage={content.coverage}>Price moves · current quantities</Method>
  </div>
}

/** Strongest at a move of `full` percent and above; text keeps its own ink, so colour never carries the reading alone. */
const heat = (changePct: number, full: number) => ({ '--heat': changePct > 0 ? 'var(--semantic-success)' : 'var(--semantic-danger)', '--heat-mix': `${changePct === 0 ? 0 : 14 + Math.min(1, Math.abs(changePct) / full) * 38}%` }) as CSSProperties

function MapVisual({ content }: { content: Content<'map'> }) {
  const rects = storyTreemap(content.tiles.map((tile) => tile.value), 100, 118)
  return <div className="holding-story holding-story--map">
    <ul className="story-map">
      {content.tiles.map((tile, index) => {
        const rect = rects[index]
        return <li key={tile.label + index} title={`${tile.label}: ${formatPercent(tile.changePct)}`}
          style={{ ...heat(tile.changePct, 8), left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.width}%`, height: `${rect.height}%`, '--i': index } as CSSProperties}>
          <div><span className={/\s/.test(tile.label) ? undefined : 'is-ticker'}>{tile.label}</span><b>{signedTenths(tile.changePct)}%</b></div>
        </li>
      })}
    </ul>
    <Method coverage={content.coverage}>Size is current value · colour is the price move</Method>
  </div>
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const DAY = 86_400_000

function CalendarVisual({ content }: { content: Content<'calendar'> }) {
  const moves = new Map(content.days.map((day) => [day.date, day.changePct]))
  const first = content.days[0].date, last = content.days[content.days.length - 1].date
  const monday = Date.parse(`${first}T00:00:00Z`) - (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7 * DAY
  const weeks = Math.floor((Date.parse(`${last}T00:00:00Z`) - monday) / (7 * DAY)) + 1
  const dates = Array.from({ length: weeks }, (_, week) => WEEKDAYS.map((_day, day) => new Date(monday + (week * 7 + day) * DAY).toISOString().slice(0, 10))).flat()
  const inRun = (date: string) => !!content.run && date >= content.run.from && date <= content.run.through
  return <div className="holding-story holding-story--calendar">
    <div className="story-calendar">
      <div className="story-calendar-head" aria-hidden="true">{WEEKDAYS.map((day) => <span key={day}>{day}</span>)}</div>
      <ol>
        {dates.map((date, index) => {
          const change = moves.get(date)
          const day = Number(date.slice(8))
          if (date < first || date > last) return <li key={date} className="is-outside" aria-hidden="true" />
          if (change === undefined || change === null) return <li key={date} className="is-closed" aria-label={`${storyShortDate(date)}: ${change === undefined ? 'market closed' : 'no price'}`}><span>{day}</span><b aria-hidden="true">–</b></li>
          return <li key={date} className={inRun(date) ? 'is-run' : undefined} style={{ ...heat(change, 2), '--i': index } as CSSProperties} aria-label={`${storyShortDate(date)}: ${formatPercent(change)}`}>
            <span>{day}</span><b>{signedTenths(change)}</b>
          </li>
        })}
      </ol>
    </div>
    <dl className="holding-facts">
      {content.run ? <Fact label="Longest climb" value={`${content.run.length} days`} detail={storyDateRange(content.run.from, content.run.through)} />
        : <Fact label="Best day" value={formatPercent(content.best.changePct)} detail={storyShortDate(content.best.date)} tone={direction(content.best.changePct)} />}
      <Fact label="Hardest day" value={formatPercent(content.worst.changePct)} detail={storyShortDate(content.worst.date)} tone={direction(content.worst.changePct)} />
    </dl>
    <Method coverage={content.coverage}>Daily move in % · current quantities</Method>
  </div>
}

function TurnaroundVisual({ content }: { content: Content<'turnaround'> }) {
  const id = useId().replace(/:/g, '')
  const { points, extreme, end } = content
  const height = 250
  const { x, y } = scale(points.map((point) => point.changePct), points.length, height, 36)
  const line = points.map((point, index) => ({ x: x(index), y: y(point.changePct) }))
  const at = points.findIndex((point) => point.date === extreme.date)
  const mark = line[at], finish = line[line.length - 1]
  const recovered = end.changePct > 0
  const zero = y(0)
  return <div className={`holding-story holding-story--turnaround${recovered ? '' : ' holding-story--faded'}`}>
    <p className="turnaround-name">{content.name}</p>
    <figure className="holding-line" aria-label={`${content.name}: ${formatPercent(extreme.changePct)} on ${storyShortDate(extreme.date)}, ${formatPercent(end.changePct)} on ${storyShortDate(end.date)}.`}>
      <svg viewBox={`0 0 400 ${height}`} fill="none" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={`${id}-above`}><rect x="0" y="0" width="400" height={zero} /></clipPath>
          <clipPath id={`${id}-below`}><rect x="0" y={zero} width="400" height={height - zero} /></clipPath>
        </defs>
        {(['above', 'below'] as const).map((side) => <g key={side} clipPath={`url(#${id}-${side})`} className={`turnaround-${side}`}>
          <path className="turnaround-area" d={`${path(line)} L${finish.x} ${zero} L${line[0].x} ${zero} Z`} />
          <path className="turnaround-line" d={path(line)} pathLength="1" />
        </g>)}
        <path className="holding-line-zero" d={`M0 ${zero}H400`} />
        <g className={recovered ? 'turnaround-below' : 'turnaround-above'}><circle cx={mark.x} cy={mark.y} r="6" />
          <text x={Math.min(340, Math.max(60, mark.x))} y={recovered ? mark.y + 28 : mark.y - 16} textAnchor="middle">{formatPercent(extreme.changePct)}</text></g>
        <g className={recovered ? 'turnaround-above' : 'turnaround-below'}><circle cx={finish.x} cy={finish.y} r="6" />
          <text x="400" y={recovered ? finish.y - 16 : finish.y + 28} textAnchor="end">{formatPercent(end.changePct)}</text></g>
      </svg>
      <figcaption><time dateTime={points[0].date}>{storyShortDate(points[0].date)}</time><time dateTime={end.date}>{storyShortDate(end.date)}</time></figcaption>
    </figure>
    <dl className="holding-facts">
      <Fact label={recovered ? 'Lowest close' : 'Highest close'} value={formatPercent(extreme.changePct)} detail={storyShortDate(extreme.date)} tone={direction(extreme.changePct)} />
      <Fact label="Finished" value={formatPercent(end.changePct)} detail={storyShortDate(end.date)} tone={direction(end.changePct)} />
    </dl>
    <Method>Measured from the start of the period</Method>
  </div>
}

function BreakevenVisual({ content }: { content: Content<'breakeven'> }) {
  return <div className="holding-story holding-story--breakeven">
    <ol className="breakeven-list">
      {content.rows.map((row, index) => <li key={row.label + index} style={{ '--reached': `${Math.max(0, Math.min(100, row.reached))}%`, '--i': index } as CSSProperties}>
        <div className="breakeven-head"><span>{row.label}</span><strong>{signedTenths(row.needed)}%</strong></div>
        <div className="breakeven-rail" aria-hidden="true"><i /></div>
        <div className="breakeven-foot"><span>{oneDecimal(row.reached)}% of cost</span><span>{formatCurrency(row.shortfall)} below</span></div>
      </li>)}
    </ol>
    <p className="holding-story-method">{content.below} of {content.priced} holdings {content.below === 1 ? 'is' : 'are'} below cost<span className="is-plain">Rise needed from today’s price, before charges and taxes</span></p>
  </div>
}

function WeightVisual({ content }: { content: Content<'weight'> }) {
  const gap = 10
  const roots = content.rows.map((row) => Math.sqrt(row.weight))
  const sum = roots.reduce((all, root) => all + root, 0)
  // Areas follow weight. The largest circle is capped so one dominant holding cannot outgrow the slide.
  const unit = Math.min((400 - gap * (roots.length - 1)) / sum, 210 / roots[0])
  const width = sum * unit + gap * (roots.length - 1)
  const tallest = roots[0] * unit
  let left = (400 - width) / 2
  return <div className="holding-story holding-story--weight">
    <svg className="weight-circles" viewBox={`0 0 400 ${tallest.toFixed(1)}`} aria-hidden="true" focusable="false">
      {roots.map((root, index) => {
        const size = root * unit
        const cx = left + size / 2
        left += size + gap
        return <g key={index} style={{ '--i': index } as CSSProperties}>
          <circle cx={cx} cy={tallest - size / 2} r={size / 2} className={index ? undefined : 'is-lead'} />
          {size > 58 && <text x={cx} y={tallest - size / 2} textAnchor="middle" dominantBaseline="central" className={index ? undefined : 'is-lead'} style={{ fontSize: `${Math.min(44, size * .28)}px` }}>{formatWhole(content.rows[index].weight)}%</text>}
        </g>
      })}
    </svg>
    <div className="weight-effect">
      <p>If one moves 10%, your total moves</p>
      <ol>{content.rows.map((row, index) => <li key={row.label + index}><span>{row.label}</span><strong>{numberFormatter({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(row.weight / 10)}%</strong></li>)}</ol>
    </div>
    <Method>With every other price unchanged</Method>
  </div>
}

export function HoldingStoryVisual({ content }: { content: HoldingStoryContent }) {
  switch (content.kind) {
    case 'versus': return <VersusVisual content={content} />
    case 'map': return <MapVisual content={content} />
    case 'calendar': return <CalendarVisual content={content} />
    case 'turnaround': return <TurnaroundVisual content={content} />
    case 'breakeven': return <BreakevenVisual content={content} />
    case 'weight': return <WeightVisual content={content} />
  }
}

