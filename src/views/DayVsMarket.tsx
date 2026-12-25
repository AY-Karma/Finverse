import type { InvestmentSnapshot } from '../investmentWorkspace'
import { selectedMarketIndices } from '../marketIndexSelection'
import { indexSessionDate } from '../marketIndexSessions'
import { privateValue } from '../privacy'
import { useMarketIndexQuotes } from '../useMarketIndexQuotes'
import { gainTone, signedPercent } from '../valuation'

const cents = (value: number) => Math.round(value * 100) / 100

/** The latest session's move beside the first index chosen in Settings, from the day's quotes alone: was it the market, or these holdings? */
export function DayVsMarket({ snapshot, allowed, hide, indexIds }: { snapshot: InvestmentSnapshot; allowed: boolean; hide: boolean; indexIds?: readonly string[] }) {
  // The whole pair, so this shares Overview's request.
  const { quotes, loading } = useMarketIndexQuotes(allowed, indexIds)
  const [index] = selectedMarketIndices(indexIds)
  const { dailyChangePct: portfolio, dailyChangeDate } = snapshot
  const quote = quotes[index.symbol]
  const market = quote?.pct ?? null
  // Only moves of the same trading day compare: exchanges keep different hours and holidays, and NAVs publish after the close.
  const indexDate = quote ? indexSessionDate(index.id, quote.at) : null

  let value = '—', detail: string, tone = ''
  if (portfolio == null || dailyChangeDate == null) detail = 'Awaiting updates'
  else if (market == null || indexDate == null) detail = loading ? 'Loading index' : 'Awaiting index'
  else if (indexDate !== dailyChangeDate) {
    detail = index.region === 'Global' ? 'Different days' : indexDate > dailyChangeDate ? 'Awaiting updates' : 'Awaiting index'
  } else {
    // Rounded first, so the difference is the one between the two figures shown.
    const lead = cents(cents(portfolio) - cents(market))
    value = lead === 0 ? 'In line' : `${Math.abs(lead).toFixed(2)} pts ${lead > 0 ? 'ahead' : 'behind'}`
    detail = `${signedPercent(cents(portfolio))} vs ${signedPercent(cents(market))}`
    tone = gainTone(lead)
  }
  return <div className="insights-summary-day">
    <span className="score-label">Day vs {index.label}</span>
    <div className="insights-summary-reading">
      <strong className={hide ? '' : tone}>{privateValue(value, hide)}</strong>
      <small>{hide ? 'Values hidden' : detail}</small>
    </div>
  </div>
}
