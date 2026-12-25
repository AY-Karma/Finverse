import { istDate } from './formatters'
import type { InvestmentSnapshot } from './investmentWorkspace'
import { hasSupportedValuationCurrency } from './valuation'

/** Shared dates and coverage wording for the Overview and Insights. */
export function portfolioDataLabels(snapshot: InvestmentSnapshot) {
  const total = snapshot.positions.length
  const supportedPositions = snapshot.positions.filter(hasSupportedValuationCurrency)
  const sessionTotal = snapshot.sessionHoldingCount
  const publishedFunds = snapshot.contributions.filter((holding) => holding.type === 'mutual-fund' && holding.dailyChange != null).length
  const hasFunds = supportedPositions.some((holding) => holding.type === 'mutual-fund')
  const hasEquities = supportedPositions.some((holding) => holding.type === 'stock' || holding.type === 'etf')
  const sessionHoldings = hasFunds ? publishedFunds ? 'session holdings' : 'stocks + ETFs'
    : sessionTotal < total ? 'INR holdings' : 'holdings'
  const sessionScope = publishedFunds ? hasEquities ? 'Stocks + ETFs + published NAVs' : 'Published NAVs' : 'Stocks + ETFs'
  const date = snapshot.dailyChangeDate
    ? istDate.format(new Date(`${snapshot.dailyChangeDate}T00:00:00+05:30`)) : null
  const sessionValue = snapshot.dailyChange ?? snapshot.reportedDailyChange
  const isPartialSession = snapshot.dailyChange == null && sessionValue != null
  const sessionLabel = `${date ? `Latest session · ${date}` : 'Session move'}${isPartialSession ? ' · Partial' : ''}`
  const coverageLabel = snapshot.dailyChangeCount
    ? isPartialSession
      ? `${snapshot.dailyChangeCount} of ${sessionTotal} ${sessionHoldings} included · Remaining updates pending`
      : `${snapshot.dailyChangeCount} of ${sessionTotal} ${sessionHoldings} report changes`
    : !hasEquities && hasFunds ? 'Awaiting published session NAVs' : 'No change amounts reported'

  if (snapshot.quotedCount === 0) {
    return {
      sessionLabel, coverageLabel, sessionValue, isPartialSession, sessionTotal, sessionHoldings, sessionScope,
      healthLabel: snapshot.pricedCount ? 'Imported only' : 'No prices',
      healthDetail: `${snapshot.pricedCount} of ${total} holdings have imported prices · Freshness unknown`,
    }
  }

  const times = Object.values(snapshot.quotes).map((quote) => quote.at)
  const oldest = istDate.format(new Date(Math.min(...times)))
  const latest = istDate.format(new Date(Math.max(...times)))
  return {
    sessionLabel, coverageLabel, sessionValue, isPartialSession, sessionTotal, sessionHoldings, sessionScope,
    healthLabel: snapshot.quotedCount < total ? 'Partial quotes' : snapshot.staleQuotes > 0 ? 'Older quotes' : 'Quoted',
    healthDetail: `${snapshot.quotedCount} of ${total} holdings quoted · As of ${oldest === latest ? latest : `${oldest} to ${latest}`}${snapshot.staleQuotes ? ` · ${snapshot.staleQuotes} older than 24h` : ''}`,
  }
}
