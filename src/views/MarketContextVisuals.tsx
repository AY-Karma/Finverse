import type { CSSProperties } from 'react'
import { dateFormatter, formatWhole, numberFormatter } from '../formatters'
import { formatPercent, signedPoints } from '../valuation'
import { BAND_LABELS, moodBand, type MarketMoodPayload } from '../marketMood'
import type { MarketStory } from '../marketStories'
import { longShare, type FuturesPosition, type PeriodPositioning } from '../periodPositioning'
import './marketMood.css'
import './marketContextVisuals.css'

const fixed = (value: number) => numberFormatter({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
const utc = (date: string) => new Date(`${date}T00:00:00Z`)
const weekday = dateFormatter({ weekday: 'short', timeZone: 'UTC' })
const dayMonth = dateFormatter({ day: 'numeric', month: 'short', timeZone: 'UTC' })

/** Long share above 50% leans bullish (green), below leans bearish (red); distance from 50 sets the depth. */
function leanTint(share: number): CSSProperties {
  const strength = Math.min(1, Math.abs(share - 50) / 35)
  return { '--lean-color': share >= 50 ? 'var(--semantic-success)' : 'var(--semantic-danger)', '--lean-mix': `${Math.round(12 + strength * 52)}%` } as CSSProperties
}

function ParticipantRow({ label, sessions, baseline, pick, showValues }: { label: string; sessions: PeriodPositioning['sessions']; baseline?: PeriodPositioning['baseline']; pick: (session: PeriodPositioning['sessions'][number]) => FuturesPosition; showValues: boolean }) {
  const last = longShare(pick(sessions[sessions.length - 1]))
  const start = baseline ? longShare(pick(baseline)) : longShare(pick(sessions[0]))
  const change = last - start
  return <div className="positioning-row">
    <div className="positioning-row-head">
      <strong>{label}</strong>
      <span>{formatWhole(last)}% long <b className={change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}>{signedPoints(change, 0)}</b></span>
    </div>
    <div className="positioning-cells" style={{ gridTemplateColumns: `repeat(${sessions.length}, minmax(0, 1fr))` }}>
      {sessions.map((session, index) => {
        const share = longShare(pick(session))
        return <span key={session.date} className="positioning-cell" style={{ ...leanTint(share), '--i': index } as CSSProperties} title={`${dayMonth.format(utc(session.date))}: ${formatWhole(share)}% long`}>
          {showValues && `${formatWhole(share)}%`}
        </span>
      })}
    </div>
  </div>
}

function VixPanel({ data }: { data: PeriodPositioning }) {
  const points = [...(data.vixBaseline ? [data.vixBaseline] : []), ...data.vix]
  const last = points[points.length - 1], first = points[0]
  const change = first && last && first !== last ? (last.close / first.close - 1) * 100 : 0
  const closes = points.map((point) => point.close)
  const low = Math.min(...closes), high = Math.max(...closes), span = high - low || 1
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${(points.length > 1 ? index / (points.length - 1) : 0.5) * 300} ${(1 - (point.close - low) / span) * 64 + 8}`).join(' ')
  const year = data.vixYear
  const yearPosition = year && year.high > year.low ? Math.min(100, Math.max(0, (last.close - year.low) / (year.high - year.low) * 100)) : null
  return <div className="positioning-vix">
    <div className="positioning-vix-head">
      <strong>India VIX</strong>
      <span>{fixed(last.close)} <b className={change > 0 ? 'is-down' : change < 0 ? 'is-up' : ''}>{formatPercent(change)}</b></span>
    </div>
    <svg className="positioning-vix-line" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true">
      <path d={line} pathLength="1" />
    </svg>
    {yearPosition !== null && year && <div className="positioning-vix-range" aria-label={`Within its one-year range of ${fixed(year.low)} to ${fixed(year.high)}`}>
      <span className="positioning-vix-rail"><i style={{ left: `${yearPosition}%` }} /></span>
      <span className="positioning-vix-range-labels"><span>1-yr low {fixed(year.low)}</span><span>high {fixed(year.high)}</span></span>
    </div>}
  </div>
}

/** FII and DII index-futures long share per session, then India VIX's path and place in its yearly range. */
export function PositioningVisual({ data }: { data: PeriodPositioning }) {
  const sessions = data.sessions
  const week = sessions.length <= 7
  const label = (date: string) => week ? weekday.format(utc(date)) : dayMonth.format(utc(date))
  const ticks = week ? sessions : [sessions[0], sessions[sessions.length - 1]]
  return <div className="positioning-story">
    <section className="positioning-futures" aria-label="Index futures, share of contracts held long">
      <span className="positioning-section-label">Index futures · share held long</span>
      <div className={`positioning-days${week ? '' : ' positioning-days--ends'}`} aria-hidden="true" style={week ? { gridTemplateColumns: `repeat(${sessions.length}, minmax(0, 1fr))` } : undefined}>
        {ticks.map((session) => <span key={session.date}>{label(session.date)}</span>)}
      </div>
      <ParticipantRow label="FIIs" sessions={sessions} baseline={data.baseline} pick={(session) => session.fii} showValues={week} />
      <ParticipantRow label="DIIs" sessions={sessions} baseline={data.baseline} pick={(session) => session.dii} showValues={week} />
    </section>
    {data.vix.length > 0 && <VixPanel data={data} />}
    <p className="positioning-source">Change since {data.baseline ? dayMonth.format(utc(data.baseline.date)) : 'the first session'}. NSE participant open interest{data.vix.length ? '; Yahoo India VIX closes' : ''}.</p>
  </div>
}

/** Score on the fear-to-greed scale, then the five inputs ranked by how hard they pull. */
export function MoodStoryVisual({ mood }: { mood: MarketMoodPayload }) {
  const score = mood.score ?? 50
  const inputs = mood.components.filter((component) => component.score !== null).sort((a, b) => Math.abs(b.score! - 50) - Math.abs(a.score! - 50))
  return <div className="mood-story">
    <div className={`mood-story-reading market-mood--${moodBand(score)}`}>
      <strong>{score}</strong>
      <span>{BAND_LABELS[moodBand(score)]}</span>
    </div>
    <div className="mood-story-scale-wrap" aria-hidden="true">
      <div className="mood-story-scale"><i style={{ left: `${score}%` }} /></div>
      <div className="mood-story-scale-labels"><span>Extreme fear</span><span>Neutral</span><span>Extreme greed</span></div>
    </div>
    <ul className="mood-story-inputs">
      {inputs.map((component, index) => <li key={component.id} className={`market-mood--${moodBand(component.score!)}`} style={{ '--i': index } as CSSProperties}>
        <span>{component.label}</span>
        <span className="mood-story-bar"><i style={{ width: `${component.score}%` }} /></span>
        <b>{component.score}</b>
        <p>{component.reading}</p>
      </li>)}
    </ul>
  </div>
}

const TYPE_COLORS: Record<string, string> = { Stocks: 'var(--story-accent)', 'Mutual funds': 'var(--chart-purple)', ETFs: 'var(--chart-value)' }
const typeColor = (label: string) => TYPE_COLORS[label] ?? 'var(--chart-grey)'

/** Share counts out of 100 that still add to 100 (largest remainder). */
function hundredths(amounts: number[]) {
  const counts = amounts.map((amount) => Math.floor(amount))
  const order = amounts.map((amount, index) => ({ index, rest: amount - Math.floor(amount) })).sort((a, b) => b.rest - a.rest)
  for (let index = 0; counts.reduce((sum, count) => sum + count, 0) < 100 && index < order.length; index++) counts[order[index].index]++
  return counts
}

/** A 10×10 grid, one square per 1% of current value, coloured by asset type; each type lists its share and unrealised return. */
export function ExposureVisual({ story }: { story: Pick<MarketStory, 'rows'> }) {
  const counts = hundredths(story.rows.map((row) => row.amount))
  const cells = story.rows.flatMap((row, type) => Array.from({ length: counts[type] }, () => typeColor(row.label)))
  return <div className="exposure-story">
    <div className="exposure-waffle" aria-hidden="true">
      {cells.map((color, index) => <i key={index} style={{ '--cell': color, '--i': index } as CSSProperties} />)}
    </div>
    <ul className="exposure-story-list">
      <li className="exposure-story-head" aria-hidden="true"><i /><span>Type</span><b>Share</b><small>Return</small></li>
      {story.rows.map((row) => <li key={row.label} style={{ '--cell': typeColor(row.label) } as CSSProperties}>
        <i aria-hidden="true" />
        <span>{row.label}</span>
        <b>{row.value}</b>
        {row.detail && <small className={`story-tone--${row.tone}`} title="Unrealised return on cost">{row.detail}</small>}
      </li>)}
    </ul>
  </div>
}
