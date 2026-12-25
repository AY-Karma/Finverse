import { istDate } from '../formatters'
import type { InvestmentSnapshot } from '../investmentWorkspace'
import { privateValue } from '../privacy'
import { useMarketIndexQuotes } from '../useMarketIndexQuotes'
import { gainTone, signedPercent } from '../valuation'

const NIFTY = { id: 'nifty-50', symbol: '^NSEI' }
const cents = (value: number) => Math.round(value * 100) / 100

/** The latest session's move beside NIFTY 50's, from the day's quotes alone: was it the market, or these holdings? */
export function DayVsMarket({ snapshot, allowed, hide, indexIds }: { snapshot: InvestmentSnapshot; allowed: boolean; hide: boolean; indexIds?: readonly string[] }) {
  // Overview's own pair when it has NIFTY 50, so both screens share one request; the default pair has it otherwise.
  const { quotes, loading } = useMarketIndexQuotes(allowed, indexIds?.includes(NIFTY.id) ? indexIds : undefined)
  const { dailyChangePct: portfolio, dailyChangeDate } = snapshot
  const quote = quotes[NIFTY.symbol]
  const market = quote?.pct ?? null
  // Only moves of the same session compare: funds publish a day's NAV after the index has closed.
  const session = dailyChangeDate ? istDate.format(new Date(`${dailyChangeDate}T00:00:00+05:30`)) : null
  const sameSession = quote != null && istDate.format(quote.at) === session
  const portfolioBehind = quote != null && dailyChangeDate != null && quote.at >= Date.parse(`${dailyChangeDate}T00:00:00+05:30`) + 86_400_000

  let value = '—', detail: string, tone = ''
  if (portfolio == null || portfolioBehind) detail = 'Awaiting updates'
  else if (market == null || !sameSession) detail = loading ? 'Loading NIFTY 50' : 'Awaiting NIFTY 50'
  else {
    // Rounded first, so the difference is the one between the two figures shown.
    const lead = cents(cents(portfolio) - cents(market))
    value = lead === 0 ? 'In line' : `${Math.abs(lead).toFixed(2)} pts ${lead > 0 ? 'ahead' : 'behind'}`
    detail = `${signedPercent(cents(portfolio))} vs ${signedPercent(cents(market))}`
    tone = lead === 0 ? '' : gainTone(lead)
  }
  return <div className="insights-summary-day">
    <span className="score-label">Day vs NIFTY 50</span>
    <div className="insights-summary-reading">
      <strong className={hide ? '' : tone}>{privateValue(value, hide)}</strong>
      <small>{hide ? 'Values hidden' : detail}</small>
    </div>
  </div>
}
