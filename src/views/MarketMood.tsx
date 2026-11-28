import { useEffect, useRef } from 'react'
import { BAND_LABELS, type MarketMoodPayload, type MoodBand } from '../marketMood'
import { useMarketMood } from '../useMarketMood'
import { dateFormatter } from '../formatters'
import { NAVIGATE_ANCHOR_EVENT } from './MonitorCalendar'
import { SkeletonRows } from './SkeletonRows'
import './marketMood.css'

export const MARKET_MOOD_ANCHOR = 'market-mood'
const BANDS: { band: MoodBand; from: number; to: number }[] = [
  { band: 'extreme-fear', from: 0, to: 25 },
  { band: 'fear', from: 25, to: 45 },
  { band: 'neutral', from: 45, to: 56 },
  { band: 'greed', from: 56, to: 76 },
  { band: 'extreme-greed', from: 76, to: 100 },
]

const sessionDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${date}T12:00:00+05:30`))

function coverage(mood: MarketMoodPayload) {
  const available = mood.components.filter((component) => component.score !== null).length
  return `${available} of ${mood.components.length} inputs`
}

/** One line in Overview's market card; opens the full reading in Insights. */
export function MarketMoodLine({ enabled, onOpen }: { enabled: boolean; onOpen: () => void }) {
  const { mood, loading, failed } = useMarketMood(enabled)
  if (!enabled) return null
  if (loading || failed || !mood?.band || mood.score === null) {
    return <p className="market-mood-line market-mood-line--quiet" role="status">Market mood {loading ? 'loading…' : 'unavailable'}</p>
  }
  const vix = mood.vix
  return <button type="button" className={`market-mood-line market-mood--${mood.band}`} onClick={onOpen}
    aria-label={`Market mood ${mood.score}, ${BAND_LABELS[mood.band]}${vix ? `, India VIX ${vix.value.toFixed(2)}` : ''}. Open in Insights.`}>
    <span className="market-mood-line-label">Market mood</span>
    <strong><i aria-hidden="true" />{mood.score} · {BAND_LABELS[mood.band]}</strong>
    {vix && <span className="market-mood-line-vix">VIX {vix.value.toFixed(2)}</span>}
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
  </button>
}

/** Insights section: the score on a fear-to-greed scale and each input in plain language. */
export function MarketMoodPanel({ enabled }: { enabled: boolean }) {
  const { mood, loading, failed, retry } = useMarketMood(enabled)
  const section = useRef<HTMLElement>(null)

  useEffect(() => {
    const reveal = () => section.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    const onAnchor = (event: Event) => { if ((event as CustomEvent<string>).detail === MARKET_MOOD_ANCHOR) reveal() }
    if (window.location.hash === `#${MARKET_MOOD_ANCHOR}`) reveal()
    window.addEventListener(NAVIGATE_ANCHOR_EVENT, onAnchor)
    return () => window.removeEventListener(NAVIGATE_ANCHOR_EVENT, onAnchor)
  }, [])

  return <section ref={section} id={MARKET_MOOD_ANCHOR} className="panel insight-panel market-mood-panel" aria-labelledby="market-mood-title">
    <div className="panel-head"><div className="panel-head-titles"><span className="panel-title" id="market-mood-title">Market mood</span><span className="section-index">Fear to greed</span></div></div>
    {!enabled ? <p className="hint">Market data is paused. Reload to continue.</p>
      : loading ? <SkeletonRows rows={3} label="Loading market mood" />
      : failed || !mood || mood.score === null || !mood.band ? <div className="market-mood-empty" role="status"><p>Market mood inputs are unavailable right now.</p><button type="button" className="btn btn--secondary btn--small" onClick={retry}>Try again</button></div>
      : <>
        <div className={`market-mood-reading market-mood--${mood.band}`}>
          <strong>{mood.score}</strong>
          <span>{BAND_LABELS[mood.band]}</span>
        </div>
        <div className="market-mood-scale" role="img" aria-label={`Score ${mood.score} on a scale from 0, extreme fear, to 100, extreme greed`}>
          {BANDS.map((item) => <span key={item.band} className={`market-mood-band market-mood--${item.band}${item.band === mood.band ? ' is-current' : ''}`} style={{ flexGrow: item.to - item.from }} />)}
          <i style={{ left: `${mood.score}%` }} />
        </div>
        <div className="market-mood-scale-labels" aria-hidden="true"><span>Extreme fear</span><span>Neutral</span><span>Extreme greed</span></div>
        <ul className="market-mood-inputs">
          {mood.components.map((component) => <li key={component.id}>
            <div><strong>{component.label}</strong><span className={component.score === null ? 'muted' : undefined}>{component.score === null ? '—' : component.score}</span></div>
            <p>{component.reading}</p>
          </li>)}
        </ul>
        <p className="market-mood-note">{mood.asOf ? `Session ${sessionDate(mood.asOf)} · ` : ''}{coverage(mood)}, equally weighted. Computed by Finverse from NSE and Yahoo end-of-day data; a sentiment reading, not a forecast.</p>
      </>}
  </section>
}
