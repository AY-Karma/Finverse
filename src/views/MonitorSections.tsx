import { useEffect, useState } from 'react'

const SECTIONS = [
  { id: 'monitor-watch-rules', label: 'Watches' },
  { id: 'monitor-reminders', label: 'Reminders' },
  { id: 'monitor-calendar', label: 'Calendar' },
  { id: 'monitor-news', label: 'News' },
] as const

/** Section links for the single-column layout. They stay in view and mark the section being read. */
export function MonitorSections({ triggered, due }: { triggered: number; due: number }) {
  const [current, setCurrent] = useState<string>(SECTIONS[0].id)
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver((entries) => {
      const entered = entries.find((entry) => entry.isIntersecting)
      if (entered) setCurrent(entered.target.id)
    }, { rootMargin: '-25% 0px -70% 0px' })
    for (const { id } of SECTIONS) {
      const section = document.getElementById(id)
      if (section) observer.observe(section)
    }
    return () => observer.disconnect()
  }, [])
  const counts: Record<string, { value: number; label: string }> = {
    'monitor-watch-rules': { value: triggered, label: 'triggered' },
    'monitor-reminders': { value: due, label: 'due' },
  }
  return <nav className="mp-section-links" aria-label="Monitor sections"><div className="mp-section-track">
    <i className="mp-section-thumb" aria-hidden="true" />
    {SECTIONS.map(({ id, label }) => {
      const count = counts[id]
      return <a key={id} href={`#${id}`} aria-current={current === id ? 'location' : undefined} onClick={() => setCurrent(id)}>
        {label}{count?.value > 0 && <span className="mp-section-count" aria-label={`${count.value} ${count.label}`}>{count.value}</span>}
      </a>
    })}
  </div></nav>
}
