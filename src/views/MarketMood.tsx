import type { CSSProperties } from 'react'
import { BAND_LABELS, moodBand, type MarketMoodPayload, type MoodBand, type MoodComponent, type MoodVisual } from '../marketMood'
import { useMarketMood } from '../useMarketMood'
import { dateFormatter, numberFormatter } from '../formatters'
import { SkeletonRows } from './SkeletonRows'
import './marketMood.css'

const BANDS: { band: MoodBand; from: number; to: number }[] = [
  { band: 'extreme-fear', from: 0, to: 25 },
  { band: 'fear', from: 25, to: 45 },
  { band: 'neutral', from: 45, to: 56 },
  { band: 'greed', from: 56, to: 76 },
  { band: 'extreme-greed', from: 76, to: 100 },
]

const shortDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${date}T12:00:00+05:30`))
const fullDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(`${date}T12:00:00+05:30`))
const number = (value: number, digits = 2) => numberFormatter({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
const whole = (value: number) => numberFormatter({ maximumFractionDigits: 0 }).format(value)
const signedPct = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))}%`

function coverage(mood: MarketMoodPayload) {
  const available = mood.components.filter((component) => component.score !== null).length
  return `${available} of ${mood.components.length} inputs`
}

/** Overview section: the score on a fear-to-greed scale, then each input with its figures and chart. */
export function MarketMoodSection({ enabled }: { enabled: boolean }) {
  const { mood, loading, failed, retry } = useMarketMood(enabled)
  return <section className="market-mood-section" aria-labelledby="market-mood-title">
    <div className="panel-head"><div className="panel-head-titles"><span className="panel-title" id="market-mood-title">Market mood</span><span className="section-index">Fear to greed</span></div></div>
    {!enabled ? <p className="hint">Market data is paused. Reload to continue.</p>
      : loading ? <SkeletonRows rows={3} label="Loading market mood" />
      : failed || !mood || mood.score === null || !mood.band ? <div className="market-mood-empty" role="status"><p>Market mood inputs are unavailable right now.</p><button type="button" className="btn btn--secondary btn--small" onClick={retry}>Try again</button></div>
      : <>
        <div className="market-mood-summary">
          <div className={`market-mood-reading market-mood--${mood.band}`}>
            <strong>{mood.score}</strong>
            <span>{BAND_LABELS[mood.band]}</span>
          </div>
          <div className="market-mood-scale" role="img" aria-label={`Score ${mood.score} on a scale from 0, extreme fear, to 100, extreme greed`}>
            {BANDS.map((item) => <span key={item.band} className={`market-mood-band market-mood--${item.band}${item.band === mood.band ? ' is-current' : ''}`} style={{ flexGrow: item.to - item.from }} />)}
            <i style={{ left: `${mood.score}%` }} />
          </div>
          <div className="market-mood-scale-labels" aria-hidden="true"><span>Extreme fear</span><span>Neutral</span><span>Extreme greed</span></div>
        </div>
        <div className="market-mood-inputs">
          {mood.components.map((component) => <MoodInput key={component.id} component={component} />)}
        </div>
        <p className="market-mood-note">{mood.asOf ? `Session ${shortDate(mood.asOf)} · ` : ''}{coverage(mood)}, equally weighted. Computed by Finverse from NSE and Yahoo end-of-day data; a sentiment reading, not a forecast.</p>
      </>}
  </section>
}

function MoodInput({ component }: { component: MoodComponent }) {
  const band = component.score === null ? null : moodBand(component.score)
  const stats = component.visual ? inputStats(component.visual) : []
  return <article className={`market-mood-input${band ? ` market-mood--${band}` : ' is-missing'}`} aria-labelledby={`mood-${component.id}`}>
    <header>
      <div><h3 id={`mood-${component.id}`}>{component.label}</h3><p>{component.reading}</p></div>
      <div className="market-mood-input-score">
        <strong>{component.score ?? '—'}</strong>
        {band && <span>{BAND_LABELS[band]}</span>}
      </div>
    </header>
    {stats.length > 0 && <dl className="market-mood-stats" style={{ '--stat-columns': stats.length } as CSSProperties}>{stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {component.visual && <MoodChart visual={component.visual} label={component.label} />}
  </article>
}

/** The two or three figures that the reading is built from. */
function inputStats(visual: MoodVisual): [string, string][] {
  if (visual.kind === 'line') {
    const closes = visual.points.map((point) => point.close), last = closes.at(-1)!
    if (visual.average) return [['NIFTY 50', number(last)], ['125-session average', number(visual.average.at(-1)!)], ['Gap', signedPct((last / visual.average.at(-1)! - 1) * 100)]]
    return [['India VIX', number(last)], ['1-year low', number(Math.min(...closes))], ['1-year high', number(Math.max(...closes))]]
  }
  if (visual.kind === 'pair') {
    const first = visual.first.at(-1)!, second = visual.second.at(-1)!
    return [[`${visual.firstLabel}, 20 sessions`, signedPct(first)], [`${visual.secondLabel}, 20 sessions`, signedPct(second)], ['Gap', `${number(Math.abs(first - second), 1)} pts`]]
  }
  if (visual.kind === 'sessions') {
    const advances = visual.sessions.reduce((sum, session) => sum + session.advances, 0)
    const declines = visual.sessions.reduce((sum, session) => sum + session.declines, 0)
    return [['Advances', whole(advances)], ['Declines', whole(declines)], ['Sessions', String(visual.sessions.length)]]
  }
  return [['Long contracts', whole(visual.long)], ['Short contracts', whole(visual.short)]]
}

function MoodChart({ visual, label }: { visual: MoodVisual; label: string }) {
  if (visual.kind === 'line') return <LineChart visual={visual} label={label} />
  if (visual.kind === 'pair') return <PairChart visual={visual} />
  if (visual.kind === 'sessions') return <div className="market-mood-sessions" role="img" aria-label={`${label}: share of NSE stocks closing higher in each session`}>
    {visual.sessions.map((session) => {
      const share = session.advances / Math.max(1, session.advances + session.declines) * 100
      return <div key={session.date}>
        <span>{shortDate(session.date)}</span>
        <div className="market-mood-split"><i className="is-up" style={{ width: `${share}%` }} /><i className="is-down" style={{ width: `${100 - share}%` }} /></div>
        <strong>{Math.round(share)}% up</strong>
      </div>
    })}
  </div>
  const share = visual.long / Math.max(1, visual.long + visual.short) * 100
  return <div className="market-mood-position" role="img" aria-label={`FII index futures: ${Math.round(share)}% long, ${Math.round(100 - share)}% short`}>
    <div className="market-mood-split market-mood-split--tall"><i className="is-up" style={{ width: `${share}%` }} /><i className="is-down" style={{ width: `${100 - share}%` }} /><b aria-hidden="true" /></div>
    <div className="market-mood-position-labels" aria-hidden="true"><span>Long {Math.round(share)}%</span><span>50% neutral</span><span>Short {Math.round(100 - share)}%</span></div>
  </div>
}

const WIDTH = 100, HEIGHT = 40, PAD = 3

function scale(values: number[]) {
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1
  return {
    x: (index: number, count: number) => count <= 1 ? WIDTH : index / (count - 1) * WIDTH,
    y: (value: number) => PAD + (1 - (value - min) / span) * (HEIGHT - PAD * 2),
  }
}

const path = (values: number[], at: ReturnType<typeof scale>) => values.map((value, index) => `${index ? 'L' : 'M'}${at.x(index, values.length).toFixed(2)},${at.y(value).toFixed(2)}`).join('')

/** India VIX over a year, or NIFTY 50 against its 125-session average. */
function LineChart({ visual, label }: { visual: Extract<MoodVisual, { kind: 'line' }>; label: string }) {
  const closes = visual.points.map((point) => point.close)
  const at = scale([...closes, ...(visual.average ?? [])])
  const line = path(closes, at)
  const last = closes.at(-1)!
  return <figure className="market-mood-chart">
    {visual.average && <div className="market-mood-legend"><span><i />NIFTY 50</span><span><i className="is-average" />125-session average</span></div>}
    <div className="market-mood-chart-plot" role="img" aria-label={`${label} chart from ${fullDate(visual.points[0].date)} to ${fullDate(visual.points.at(-1)!.date)}`}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        <path className="market-mood-area" d={`${line}L${WIDTH},${HEIGHT}L0,${HEIGHT}Z`} />
        {visual.average && <path className="market-mood-average" d={path(visual.average, at)} vectorEffect="non-scaling-stroke" />}
        <path className="market-mood-line-path" d={line} vectorEffect="non-scaling-stroke" />
      </svg>
      <i className="market-mood-dot" style={{ left: '100%', top: `${at.y(last) / HEIGHT * 100}%` }} />
    </div>
    <figcaption><span>{fullDate(visual.points[0].date)}</span><span>{fullDate(visual.points.at(-1)!.date)}</span></figcaption>
  </figure>
}

/** NIFTY 50 and gold, both rebased to 0% twenty sessions ago. */
function PairChart({ visual }: { visual: Extract<MoodVisual, { kind: 'pair' }> }) {
  const at = scale([0, ...visual.first, ...visual.second])
  return <figure className="market-mood-chart">
    <div className="market-mood-legend"><span><i />{visual.firstLabel}</span><span><i className="is-gold" />{visual.secondLabel}</span></div>
    <div className="market-mood-chart-plot" role="img" aria-label={`${visual.firstLabel} ${signedPct(visual.first.at(-1)!)} and ${visual.secondLabel} ${signedPct(visual.second.at(-1)!)} over 20 sessions`}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        <path className="market-mood-zero" d={`M0,${at.y(0).toFixed(2)}L${WIDTH},${at.y(0).toFixed(2)}`} vectorEffect="non-scaling-stroke" />
        <path className="market-mood-gold" d={path(visual.second, at)} vectorEffect="non-scaling-stroke" />
        <path className="market-mood-line-path" d={path(visual.first, at)} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
    <figcaption><span>{fullDate(visual.dates[0])}</span><span>{fullDate(visual.dates.at(-1)!)}</span></figcaption>
  </figure>
}
