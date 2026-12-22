import { useState } from 'react'
import { CHART_COLORS, type ChartColor } from '../chartPalette'
import type { SectorAllocation } from '../investmentWorkspace'
import type { LiveQuote, Position } from '../types'
import { assetTypeLabel } from '../instruments'
import { InsightReading, InsightSlides } from './InsightSlides'
import { MarketCapExposure } from './MarketCapExposure'
import { ShareBreakdown, type ShareGroup } from './ShareBreakdown'

const SECTOR_COLORS: ChartColor[] = ['purple', 'green', 'blue', 'orange', 'teal', 'pink', 'yellow', 'brown', 'red', 'grey']
/** Where the money sits, by sector and by company size, on one card. */
export function ExposureCards({ sectors, positions, quotes, allowExternalData, formatValue }: {
  sectors: SectorAllocation[]
  positions: Position[]
  quotes: Record<string, LiveQuote>
  allowExternalData: boolean
  formatValue: (value: number) => string
}) {
  const [active, setActive] = useState<string | null>(null)
  const valued = sectors.filter((sector) => sector.value > 0)
  if (!valued.length) return <div className="expo-empty">No valued exposure yet.</div>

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

  return <InsightSlides label="Exposure view" slides={[
    {
      key: 'sectors', label: 'Sectors',
      content: <InsightReading reading={`${largest.weight.toFixed(1)}%`} note={largest.label} summary={valued.length === 1 ? 'All in one group.' : `Largest of ${valued.length}.`}>
        <ShareBreakdown className="expo-mix" groups={groups} active={active} onActive={setActive} label="Exposure by sector and type" />
      </InsightReading>,
    },
    { key: 'market-cap', label: 'Market cap', content: <MarketCapExposure positions={positions} quotes={quotes} hideValues={false} allowExternalData={allowExternalData} /> },
  ]} />
}
