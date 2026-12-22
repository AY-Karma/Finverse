import { useRef, useState, type CSSProperties, type ReactNode, type TouchEvent } from 'react'
import './insightSlides.css'

export interface InsightSlide {
  key: string
  label: string
  count?: number
  content: ReactNode
}

const SWIPE = 40

/** One card, several views: a sliding switch, or a swipe, moves between them. Every view stays laid out, so the card keeps its height. */
export function InsightSlides({ label, slides, start, aside }: {
  label: string
  slides: InsightSlide[]
  /** The view shown until one is picked. */
  start?: string
  /** Sits at the other end of the switch's row. */
  aside?: ReactNode
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const at = (key: string | null | undefined) => slides.findIndex((slide) => slide.key === key)
  const index = Math.max(at(picked) >= 0 ? at(picked) : at(start), 0)
  const onTouchEnd = (event: TouchEvent) => {
    if (!touch.current) return
    const x = event.changedTouches[0].clientX - touch.current.x
    const y = event.changedTouches[0].clientY - touch.current.y
    touch.current = null
    const next = slides[index + (x < 0 ? 1 : -1)]
    if (next && Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) * 1.5) setPicked(next.key)
  }

  return <div className="insight-slides">
    <div className="insight-slides-head">
      <div className="slide-switch" role="group" aria-label={label} style={{ '--slides': slides.length, '--slide': index } as CSSProperties}>
        <i aria-hidden="true" />
        {slides.map((slide, position) => <button key={slide.key} type="button" aria-pressed={position === index} onClick={() => setPicked(slide.key)}>
          {slide.label}{slide.count != null && <span>{slide.count}</span>}
        </button>)}
      </div>
      {aside}
    </div>
    <div className="insight-slides-view" onTouchStart={(event) => { touch.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null }} onTouchEnd={onTouchEnd} onTouchCancel={() => { touch.current = null }}>
      <div className="insight-slides-track" style={{ '--slide': index } as CSSProperties}>
        {slides.map((slide, position) => <section key={slide.key} className="insight-slide" aria-label={slide.label} inert={position !== index}>{slide.content}</section>)}
      </div>
    </div>
  </div>
}

/** One large reading and what it belongs to, over a picture that fills the rest of the slide. */
export function InsightReading({ reading, note, summary, help, tone, className = '', children }: {
  reading: string
  note?: string
  summary: ReactNode
  help?: ReactNode
  tone?: 'up' | 'down'
  className?: string
  children: ReactNode
}) {
  return <div className={`insight-reading ${className}`.trim()}>
    <div>
      <div className="insight-reading-line"><strong className={tone}>{reading}</strong>{note && <span title={note}>{note}</span>}{help}</div>
      <div className="insight-reading-summary">{summary}</div>
    </div>
    {children}
  </div>
}
