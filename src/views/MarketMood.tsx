import { BAND_LABELS, moodBand, type MarketMoodPayload, type MoodBand, type MoodComponent, type MoodComponentId, type MoodVisual } from '../marketMood'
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

const SUMMARIES: Record<MoodBand, string> = {
  'extreme-fear': 'Investors are very cautious.',
  fear: 'Investors are cautious.',
  neutral: 'Investors feel balanced.',
  greed: 'Investors are confident.',
  'extreme-greed': 'Investors are very confident.',
}

const NAMES: Record<MoodComponentId, string> = {
  volatility: 'Market swings',
  momentum: 'Trend',
  breadth: 'Rising stocks',
  'safe-haven': 'Stocks vs gold',
  'fii-futures': 'FII position',
}

/** Rows only say which way a signal leans; the full band and score stay with the overall mood and screen readers. */
type Lean = 'fear' | 'neutral' | 'greed'
const leanOf = (band: MoodBand): Lean => band === 'extreme-fear' ? 'fear' : band === 'extreme-greed' ? 'greed' : band

const shortDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${date}T12:00:00+05:30`))
const oneDecimal = (value: number) => numberFormatter({ maximumFractionDigits: 1 }).format(value)
const share = (part: number, rest: number) => part / Math.max(1, part + rest) * 100

function note(mood: MarketMoodPayload) {
  const used = mood.components.filter((component) => component.score !== null).length, total = mood.components.length
  return [mood.asOf && shortDate(mood.asOf), used < total && `Based on ${used} of ${total} signals`, 'Not a forecast'].filter(Boolean).join(' · ')
}

/** Overview section: the overall mood on a fear-to-greed scale beside one plain row per signal. */
export function MarketMoodSection({ enabled }: { enabled: boolean }) {
  const { mood, loading, failed, retry } = useMarketMood(enabled)
  const title = <span className="panel-title" id="market-mood-title">Market mood</span>
  const ready = enabled && !loading && !failed && mood && mood.score !== null && mood.band ? { ...mood, score: mood.score, band: mood.band } : null
  return <section className="market-mood-section" aria-labelledby="market-mood-title">
    {ready ? <div className="market-mood-layout">
      <div className={`market-mood-overall market-mood--${ready.band}`}>
        {title}
        <div className="market-mood-summary">
          <p className="market-mood-reading"><strong>{ready.score}</strong> <span>{BAND_LABELS[ready.band]}</span></p>
          <p className="market-mood-sentence">{SUMMARIES[ready.band]}</p>
          <div className="market-mood-scale" role="img" aria-label={`Score ${ready.score} out of 100, where 0 is extreme fear and 100 is extreme greed`}>
            {BANDS.map((item) => <span key={item.band} className={`market-mood-band market-mood--${item.band}${item.band === ready.band ? ' is-current' : ''}`} style={{ flexGrow: item.to - item.from }} />)}
            <i style={{ left: `${ready.score}%` }} />
          </div>
          <div className="market-mood-ends" aria-hidden="true"><span>Fear</span><span>Greed</span></div>
        </div>
        <p className="market-mood-note">{note(ready)}</p>
      </div>
      <ul className="market-mood-rows">
        {ready.components.map((component) => <MoodRow key={component.id} component={component} />)}
      </ul>
    </div> : <div className="market-mood-pending">
      {title}
      {!enabled ? <p>Market data is paused. Reload to continue.</p>
        : loading ? <SkeletonRows rows={5} label="Loading market mood" />
        : <div className="market-mood-empty" role="status"><p>Market mood is unavailable right now.</p><button type="button" className="btn btn--secondary btn--small" onClick={retry}>Try again</button></div>}
    </div>}
  </section>
}

/** One signal: its name, what it says in plain words, a small chart and which way it leans. */
function MoodRow({ component }: { component: MoodComponent }) {
  const { id, score, visual } = component
  if (score === null) return <li className="market-mood-row is-missing"><h3>{NAMES[id]}</h3><p>No reading today</p></li>
  const band = moodBand(score), lean = leanOf(band)
  return <li className={`market-mood-row market-mood--${lean}`}>
    <h3>{NAMES[id]}</h3>
    <p>{plainLine(component, lean)}</p>
    {visual && <div className="market-mood-spark" aria-hidden="true"><Spark visual={visual} /></div>}
    <span className="market-mood-chip" aria-hidden="true">{BAND_LABELS[lean]}</span>
    <span className="sr-only">{BAND_LABELS[band]}, score {score} out of 100</span>
  </li>
}

/** What the signal says, computed from the same figures as its score. */
function plainLine({ id, visual, reading }: MoodComponent, lean: Lean): string {
  // The volatility score falls as India VIX rises, so fear means bigger swings.
  if (id === 'volatility') return { fear: 'Bumpier than usual', neutral: 'About normal', greed: 'Calmer than usual' }[lean]
  if (visual?.kind === 'line' && visual.average?.length) {
    const gap = (visual.points.at(-1)!.close / visual.average.at(-1)! - 1) * 100, size = oneDecimal(Math.abs(gap))
    return size === '0' ? 'NIFTY 50 is at its 6-month average' : `NIFTY 50 is ${size}% ${gap > 0 ? 'above' : 'below'} its 6-month average`
  }
  if (visual?.kind === 'pair') {
    const gap = visual.first.at(-1)! - visual.second.at(-1)!, size = oneDecimal(Math.abs(gap))
    return size === '0' ? 'Stocks and gold are level this past month' : `${gap > 0 ? 'Stocks beat gold' : 'Gold beat stocks'} by ${size}% this past month`
  }
  if (visual?.kind === 'sessions') {
    const total = (key: 'advances' | 'declines') => visual.sessions.reduce((sum, session) => sum + session[key], 0)
    const rising = Math.round(share(total('advances'), total('declines')))
    // The share pools each day's risers, so it describes a typical day, not the gain over the whole period.
    return visual.sessions.length === 1 ? `${rising}% of stocks rose on the latest day` : `On average, ${rising}% of stocks rose each day`
  }
  if (visual?.kind === 'split') {
    const long = Math.round(share(visual.long, visual.short))
    return long === 50 ? 'Evenly long and short on index futures' : long > 50 ? `${long}% long on index futures` : `${100 - long}% short on index futures`
  }
  return reading
}

/** Stocks take the row's colour; whatever they are measured against is a grey dashed line or a grey track. */
function Spark({ visual }: { visual: MoodVisual }) {
  if (visual.kind === 'line') return <Lines main={visual.points.map((point) => point.close)} reference={visual.average} />
  if (visual.kind === 'pair') return <Lines main={visual.first} reference={visual.second} />
  if (visual.kind === 'split') return <div className="market-mood-split"><i style={{ width: `${share(visual.long, visual.short)}%` }} /></div>
  // Each day grows up or down from the middle line, where half of all stocks rose.
  const gaps = visual.sessions.map((session) => share(session.advances, session.declines) - 50)
  const reach = Math.max(12, ...gaps.map(Math.abs))
  return <div className="market-mood-days">
    {gaps.map((gap, index) => <span key={visual.sessions[index].date} className={gap >= 0 ? 'is-up' : 'is-down'}><i style={{ height: `${Math.max(6, Math.abs(gap) / reach * 50)}%` }} /></span>)}
  </div>
}

const WIDTH = 100, HEIGHT = 30, PAD = 2

function Lines({ main, reference }: { main: number[]; reference?: number[] }) {
  const values = [...main, ...(reference ?? [])], min = Math.min(...values), span = Math.max(...values) - min || 1
  const path = (series: number[]) => series.map((value, index) => `${index ? 'L' : 'M'}${(index / Math.max(1, series.length - 1) * WIDTH).toFixed(2)},${(PAD + (1 - (value - min) / span) * (HEIGHT - PAD * 2)).toFixed(2)}`).join('')
  return <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
    {reference && <path className="market-mood-reference" d={path(reference)} vectorEffect="non-scaling-stroke" />}
    <path className="market-mood-line" d={path(main)} vectorEffect="non-scaling-stroke" />
  </svg>
}
