import { dateFormatter } from '../formatters'
import type { WeeklyStoryContent } from '../weeklyStories'
import { formatPercent, signedCurrency } from '../valuation'
import './weeklyStoryVisual.css'

const tone = (value: number) => value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral'
const asDate = (date: string) => new Date(`${date}T00:00:00Z`)
const shortDate = (date: string) => dateFormatter({ day: 'numeric', month: 'short', timeZone: 'UTC' }).format(asDate(date))

export function WeeklyStoryVisual({ content }: { content: WeeklyStoryContent }) {
  const maximum = Math.max(...content.sectors.map((sector) => Math.abs(sector.change)), 1)
  return <div className="weekly-story weekly-story--sectors">
    <div className="weekly-sector-result"><strong className={`story-tone--${tone(content.net)}`}>{signedCurrency(content.net)}</strong><span>Net move in classified stocks</span></div>
    <ol className="weekly-sector-list">
      {content.sectors.map((sector) => <li key={sector.label}>
        <div className="weekly-sector-figures"><strong>{sector.label}</strong><span className={`story-tone--${tone(sector.change)}`}><b>{signedCurrency(sector.change)}</b><small>{formatPercent(sector.changePct)}</small></span></div>
        <div className="weekly-sector-rail" aria-hidden="true"><i className={`story-tone--${tone(sector.change)}`} style={{ left: `${sector.change < 0 ? 50 - Math.abs(sector.change) / maximum * 50 : 50}%`, width: `${Math.abs(sector.change) / maximum * 50}%` }} /></div>
      </li>)}
    </ol>
    <p className="weekly-story-scope">Your stocks · current quantities<span>{shortDate(content.from)} → {shortDate(content.through)}{content.covered < content.total ? ` · ${content.covered} of ${content.total} stocks covered` : ''}</span></p>
  </div>
}
