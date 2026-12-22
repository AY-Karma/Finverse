import type { CSSProperties } from 'react'
import { InsightCard } from './InsightCard'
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

/** The biggest rises and falls, side by side. The picture keeps one height however many holdings moved. */
export function MoverCards({ gainers, losers, summary }: { gainers: MoverItem[]; losers: MoverItem[]; summary: { gainers: string; losers: string } }) {
  const paired = gainers.length > 0 && losers.length > 0
  if (!gainers.length && !losers.length) return null
  return <div className="insight-cards-frame">
    <div className={`insight-cards${paired ? ' insight-cards--paired' : ''}`}>
      {gainers.length > 0 && <MoverCard label="Gainers" tone="up" items={gainers} summary={paired ? summary.gainers : `${summary.gainers} No falls reported.`} />}
      {losers.length > 0 && <MoverCard label="Losers" tone="down" items={losers} summary={paired ? summary.losers : `${summary.losers} No rises reported.`} />}
    </div>
  </div>
}

function MoverCard({ label, tone, items, summary }: { label: string; tone: 'up' | 'down'; items: MoverItem[]; summary: string }) {
  const shown = [...items].sort((left, right) => right.size - left.size).slice(0, MAX_MOVERS)
  return <InsightCard label={label} tone={tone} chip={String(shown.length)} reading={shown[0].text} note={shown[0].label} summary={summary}>
    <div className={`movers movers--${tone}`}>
      {shown.map((item) => <div key={item.id} className="mover" tabIndex={0} role="img" aria-label={`${item.name}: ${item.text}`}
        style={{ '--size': `${item.size > 0 ? Math.min(Math.max(item.size, 3), 100) : 0}%` } as CSSProperties}>
        <span className="mover-track"><i /></span>
        <span className="mover-name" title={item.name}>{item.label}</span>
        <span className="mover-value">{item.text}{item.detail && <small>{item.detail}</small>}</span>
      </div>)}
    </div>
  </InsightCard>
}
