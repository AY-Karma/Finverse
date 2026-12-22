import { useEffect, useMemo, useState } from 'react'
import type { LiveQuote, Position } from '../types'
import { calculateMarketCapExposure, type CapBand } from '../marketCapExposure'
import { AMFI_CLASSIFICATION_PAGE, type MarketCapReference } from '../marketCapProtocol'
import { getCachedMarketCapReference, loadMarketCapReference } from '../marketCapReference'
import { isIsin } from '../nsePricingProtocol'
import { formatCurrency } from '../valuation'
import { HiddenValuesState } from './HiddenValuesState'
import { InsightCard } from './InsightCard'
import { RiskHelp } from './RiskHelp'
import { ShareBreakdown } from './ShareBreakdown'
import './MarketCapExposure.css'
import { useMarketCapPositions } from '../useMarketCapPositions'

/** Company size runs from the strongest blue to the greyest; funds and unknown companies stay outside that scale. */
const BAND_COLORS: Record<CapBand, string> = {
  large: 'var(--primary-hover)',
  mid: 'color-mix(in srgb, var(--primary-hover) 65%, var(--ink-faint))',
  small: 'color-mix(in srgb, var(--primary-hover) 25%, var(--ink-faint))',
  other: 'var(--ink-tertiary)',
  funds: 'var(--chart-purple)',
  unclassified: 'repeating-linear-gradient(135deg, var(--ink-faint) 0 1px, var(--surface-3) 1px 4px)',
}

export interface MarketCapSelection { label: string; positionIds: string[] }

interface MarketCapExposureProps {
  positions: Position[]
  quotes: Record<string, LiveQuote>
  hideValues: boolean
  allowExternalData?: boolean
  paired?: boolean
  onBandCount?: (count: number) => void
  onHighlight?: (selection: MarketCapSelection | null) => void
}

export function MarketCapExposure({ positions, quotes, hideValues, allowExternalData = false, paired = false, onBandCount, onHighlight }: MarketCapExposureProps) {
  const resolved = useMarketCapPositions(positions, quotes, allowExternalData, hideValues)
  const [reference, setReference] = useState<MarketCapReference | null>(() => allowExternalData && !hideValues ? getCachedMarketCapReference() : null)
  const [activeBand, setActiveBand] = useState<string | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const hasEligibleStocks = resolved.positions.some((position) => position.type === 'stock' && !position.identityIssue && isIsin(position.isin))

  useEffect(() => {
    if (!allowExternalData || hideValues || !hasEligibleStocks) {
      setReference(null)
      setLoading(false)
      setUnavailable(false)
      return
    }
    const controller = new AbortController()
    const cached = getCachedMarketCapReference()
    setReference(cached)
    setLoading(!cached)
    setUnavailable(false)
    void loadMarketCapReference(controller.signal).then((value) => {
      if (!controller.signal.aborted) setReference(value)
    }).catch(() => {
      if (!controller.signal.aborted) { setReference(null); setUnavailable(true) }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [allowExternalData, hideValues, hasEligibleStocks])
  useEffect(() => { if (hideValues) { setActiveBand(null); setHelpOpen(false) } }, [hideValues])
  const result = useMemo(() => calculateMarketCapExposure(resolved.positions, resolved.quotes, allowExternalData ? reference?.records ?? [] : []), [resolved.positions, resolved.quotes, reference, allowExternalData])
  const visibleBuckets = result.buckets.filter((bucket) => bucket.value > 0)
  const selected = visibleBuckets.find((bucket) => bucket.band === activeBand)
  const bandCount = visibleBuckets.length
  useEffect(() => { onBandCount?.(bandCount) }, [bandCount, onBandCount])
  useEffect(() => {
    onHighlight?.(!hideValues && selected ? { label: selected.label, positionIds: [...new Set(selected.members.map((member) => member.positionId))] } : null)
  }, [selected, hideValues, onHighlight])
  useEffect(() => () => onHighlight?.(null), [onHighlight])

  if (hideValues) return <div className="market-cap-exposure"><HiddenValuesState /></div>

  const largest = visibleBuckets.length ? visibleBuckets.reduce((top, bucket) => bucket.weight > top.weight ? bucket : top) : null
  const summary = loading || resolved.loading ? <span role="status">Loading market classifications</span>
    : !allowExternalData ? 'Market data paused · reload this tab'
      : unavailable ? <span role="status">AMFI classifications are temporarily unavailable</span>
        : visibleBuckets.length === 1 ? 'All in one group.' : largest ? `Largest of ${visibleBuckets.length}.` : 'No valued exposure yet.'

  return <InsightCard className="market-cap-exposure" label="Market cap" reading={largest ? `${largest.weight.toFixed(1)}%` : '—'} note={largest?.label} summary={summary}
    help={<RiskHelp id="market-cap-source" label="Market cap" actionLabel="Where market cap groups come from" open={helpOpen} onOpenChange={setHelpOpen}>
      <strong>Market cap</strong>
      <span>Stocks match by exact ISIN against <a className="market-cap-source-link" href={AMFI_CLASSIFICATION_PAGE} target="_blank" rel="noreferrer">AMFI's published classifications</a>.</span>
    </RiskHelp>}>
    <ShareBreakdown className="market-cap-bands" tilesClassName="market-cap-ribbon" label="Market-cap allocation" paired={paired} active={activeBand} onActive={setActiveBand}
      tilesLabel={`Market-cap exposure: ${visibleBuckets.map((bucket) => `${bucket.label} ${bucket.weight.toFixed(1)}%`).join(', ')}`}
      groups={visibleBuckets.map((bucket) => ({
        key: bucket.band, label: bucket.label, weight: bucket.weight, value: formatCurrency(bucket.value), color: BAND_COLORS[bucket.band], rowClassName: `market-cap-band market-cap-band--${bucket.band}`,
      }))} />
  </InsightCard>
}
