import { useState } from 'react'
import { CHART_COLORS, type ChartColor } from '../chartPalette'
import type { SectorAllocation } from '../investmentWorkspace'
import type { LiveQuote, Position } from '../types'
import { assetTypeLabel } from '../instruments'
import { InsightCard } from './InsightCard'
import { MarketCapExposure } from './MarketCapExposure'
import { ShareBreakdown, shareRows, type ShareGroup } from './ShareBreakdown'

const SECTOR_COLORS: ChartColor[] = ['purple', 'green', 'blue', 'orange', 'teal', 'pink', 'yellow', 'brown', 'red', 'grey']
const MAX_PAIRED_ROWS = 4

/** The two cards share a row only while both lists are short and close enough in length to end level. */
export function exposureFitsPair(sectorCount: number, bandCount: number): boolean {
  const rows = [shareRows(sectorCount), shareRows(bandCount)]
  return Math.max(...rows) <= MAX_PAIRED_ROWS && Math.max(...rows) <= Math.min(...rows) * 3
}

export function ExposureCards({ sectors, positions, quotes, allowExternalData, formatValue }: {
  sectors: SectorAllocation[]
  positions: Position[]
  quotes: Record<string, LiveQuote>
  allowExternalData: boolean
  formatValue: (value: number) => string
}) {
  const [bandCount, setBandCount] = useState(0)
  const [active, setActive] = useState<string | null>(null)
  const valued = sectors.filter((sector) => sector.value > 0)
  if (!valued.length) return <div className="expo-empty">No valued exposure yet.</div>

  const paired = exposureFitsPair(valued.length, bandCount)
  const largest = valued.reduce((top, sector) => sector.weight > top.weight ? sector : top)
  const groups = valued.map((sector, index): ShareGroup => {
    const type = sector.type === 'mixed' ? 'Mixed' : assetTypeLabel(sector.type)
    const count = `${sector.count} ${sector.count === 1 ? 'position' : 'positions'}`
    const context = sector.label.toLowerCase() === type.toLowerCase() ? count : `${type} · ${count}`
    return {
      key: sector.label, label: sector.label, weight: sector.weight, value: formatValue(sector.value),
      color: CHART_COLORS[SECTOR_COLORS[index % SECTOR_COLORS.length]],
      description: `${sector.label} ${sector.weight.toFixed(1)}% ${context} ${formatValue(sector.value)}`,
      rowClassName: 'expo-row',
    }
  })

  return <div className="insight-cards-frame">
    <div className={`insight-cards${paired ? ' insight-cards--paired' : ''}`}>
      <InsightCard label="Sectors" reading={`${largest.weight.toFixed(1)}%`} note={largest.label}
        summary={valued.length === 1 ? 'All in one group.' : `Largest of ${valued.length}.`}>
        <ShareBreakdown className="expo-mix" groups={groups} paired={paired} active={active} onActive={setActive} label="Exposure by sector and type" />
      </InsightCard>
      <MarketCapExposure positions={positions} quotes={quotes} hideValues={false} allowExternalData={allowExternalData} paired={paired} onBandCount={setBandCount} />
    </div>
  </div>
}
