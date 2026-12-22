import type { ReactNode } from 'react'
import './insightCard.css'

/** The risk checks' card shape for the rest of Insights: name and count, one large reading, then a picture and its figures. */
export function InsightCard({ label, chip, reading, note, summary, help, tone, className = '', children }: {
  label: string
  chip?: string
  reading: string
  /** What the reading belongs to, such as a sector or a holding. */
  note?: string
  summary: ReactNode
  help?: ReactNode
  tone?: 'up' | 'down'
  className?: string
  children: ReactNode
}) {
  return <article className={`insight-card${className ? ` ${className}` : ''}`} aria-label={label}>
    <div className="insight-card-head">
      <span className="insight-card-label">{label}{help}</span>
      {chip && <span className={`insight-card-chip${tone ? ` insight-card-chip--${tone}` : ''}`}>{chip}</span>}
      <div className="insight-card-reading"><strong className={tone}>{reading}</strong>{note && <span title={note}>{note}</span>}</div>
      <div className="insight-card-summary">{summary}</div>
    </div>
    {children}
  </article>
}
