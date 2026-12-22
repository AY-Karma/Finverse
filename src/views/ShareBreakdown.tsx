import { useEffect, useState } from 'react'
import './exposureCards.css'

export interface ShareGroup {
  key: string
  label: string
  weight: number
  value: string
  color: string
  /** Read out for the row, where the visible text alone is too short. */
  description?: string
  rowClassName?: string
}

const TILES = 100

/** Whole tiles per group, always 100 in total: the largest remainders take what rounding down leaves over. */
export function shareTiles(weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (total <= 0) return weights.map(() => 0)
  const exact = weights.map((weight) => weight / total * TILES)
  const tiles = exact.map(Math.floor)
  const byRemainder = exact.map((_, index) => index).sort((left, right) => (exact[right] - tiles[right]) - (exact[left] - tiles[left]))
  const spare = TILES - tiles.reduce((sum, count) => sum + count, 0)
  for (const index of byRemainder.slice(0, spare)) tiles[index] += 1
  return tiles
}

/** Lines the list takes in a paired card, where more than four groups split into two columns. */
export const shareRows = (count: number) => count > 4 ? Math.ceil(count / 2) : count

/** One hundred tiles, one per cent each, over the list they stand for. */
export function ShareBreakdown({ groups, paired, active, onActive, label, className = '', tilesClassName = '', tilesLabel }: {
  groups: ShareGroup[]
  paired: boolean
  active: string | null
  onActive: (key: string | null) => void
  label: string
  className?: string
  tilesClassName?: string
  tilesLabel?: string
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const shown = hovered ?? focused
  useEffect(() => { onActive(shown) }, [shown, onActive])
  const tiles = shareTiles(groups.map((group) => group.weight))
  const hover = (key: string) => ({ onMouseEnter: () => setHovered(key), onMouseLeave: () => setHovered(null) })
  const split = groups.length > 4 || (!paired && groups.length > 1)

  return <div className={`share-breakdown ${className}`.trim()} aria-label={label} role="group">
    <div className={`share-tiles ${tilesClassName}`.trim()} {...(tilesLabel ? { role: 'img', 'aria-label': tilesLabel } : { 'aria-hidden': true })}>
      {groups.flatMap((group, index) => Array.from({ length: tiles[index] }, (_, tile) => <i key={`${group.key}:${tile}`} data-group={group.key}
        className={active != null && active !== group.key ? 'is-dim' : undefined} style={{ background: group.color }} {...hover(group.key)} />))}
    </div>
    <div className={`share-list${split ? ' share-list--split' : ''}`}>
      {groups.map((group) => <button key={group.key} type="button" className={`share-row${group.rowClassName ? ` ${group.rowClassName}` : ''}`}
        aria-pressed={active === group.key} aria-label={group.description} {...hover(group.key)}
        onFocus={() => setFocused(group.key)} onBlur={() => setFocused(null)} onClick={() => setFocused(group.key)}>
        <i style={{ background: group.color }} aria-hidden="true" />
        <span className="share-name" title={group.label}>{group.label}</span>
        <span className="share-weight">{group.weight.toFixed(1)}%</span>
        <span className="share-value">{group.value}</span>
      </button>)}
    </div>
  </div>
}
