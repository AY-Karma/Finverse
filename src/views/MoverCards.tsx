import type { CSSProperties, ReactNode } from 'react'
import { InsightReading, InsightSlides, type InsightSlide } from './InsightSlides'
import './moverCards.css'

export interface MoverItem {
  id: string
  label: string
  name: string
  /** Share of the largest move on either side, 0 to 100, so both cards use one scale. */
  size: number
  text: string
  detail?: string
}

const MAX_MOVERS = 5

/** The biggest rises and falls on one card. The picture keeps one height however many holdings moved. */
export function MoverCards({ gainers, losers, summary, aside, more }: {
  gainers: MoverItem[]
  losers: MoverItem[]
  summary: { gainers: string; losers: string }
  aside?: ReactNode
  /** A further view after the two, such as the full list. */
  more?: InsightSlide
}) {
  if (!gainers.length && !losers.length) return null
  return <InsightSlides label="Movers view" start={gainers.length ? 'gainers' : 'losers'} aside={aside} slides={[
    { key: 'gainers', label: 'Gainers', count: Math.min(gainers.length, MAX_MOVERS), content: <Movers tone="up" items={gainers} summary={summary.gainers} empty="No rises reported." /> },
    { key: 'losers', label: 'Losers', count: Math.min(losers.length, MAX_MOVERS), content: <Movers tone="down" items={losers} summary={summary.losers} empty="No falls reported." /> },
    ...(more ? [more] : []),
  ]} />
}

function Movers({ tone, items, summary, empty }: { tone: 'up' | 'down'; items: MoverItem[]; summary: string; empty: string }) {
  if (!items.length) return <p className="movers-empty">{empty}</p>
  const shown = [...items].sort((left, right) => right.size - left.size).slice(0, MAX_MOVERS)
  return <InsightReading tone={tone} reading={shown[0].text} note={shown[0].label} summary={summary}>
    <div className={`movers movers--${tone}`}>
      {shown.map((item) => <div key={item.id} className="mover" tabIndex={0} role="img" aria-label={`${item.name}: ${item.text}`}
        style={{ '--size': `${item.size > 0 ? Math.min(Math.max(item.size, 3), 100) : 0}%` } as CSSProperties}>
        <span className="mover-track"><i /></span>
        <span className="mover-name" title={item.name}>{item.label}</span>
        <span className="mover-value">{item.text}{item.detail && <small>{item.detail}</small>}</span>
      </div>)}
    </div>
  </InsightReading>
}
