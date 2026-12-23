import type { Position } from './types'
import { normalizePosition } from './instruments'

export interface ResearchLink {
  label: string
  url: string
  description: string
  kind: 'search' | 'page'
}

export function researchSource(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    return ({ 'nseindia.com': 'NSE India', 'tradingview.com': 'TradingView', 'screener.in': 'Screener', 'google.com': 'Google Search', 'news.google.com': 'Google News' } as Record<string, string>)[host] || host
  } catch { return 'External source' }
}

function tickerBase(symbol: string): string {
  return symbol.toUpperCase().replace(/\.(NS|NSE|BO|BSE)$/, '').replace(/[^A-Z0-9&_-]/g, '')
}

function screenerFallbackSearchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`site:screener.in ${query.trim()}`)}`
}

export function supportsCompanyResearch(position: Position): boolean {
  const { exchange } = normalizePosition(position)
  return position.type === 'stock' && (exchange === 'NSE' || exchange === 'BSE')
}

function sourceSearch(label: string, query: string, description: string): ResearchLink {
  return { label, url: `https://www.google.com/search?q=${encodeURIComponent(query)}`, description, kind: 'search' }
}

export function marketLinks(position: Position): ResearchLink[] {
  const name = position.name?.trim() || position.ticker
  const symbol = tickerBase(position.ticker)
  if (position.type === 'mutual-fund') return [
    sourceSearch('Scheme factsheet', `${name} ${position.amc || ''} official factsheet`, 'Check the plan, mandate, holdings and benchmark.'),
    sourceSearch('Costs and risk', `${name} official expense ratio exit load riskometer`, 'Verify fees and risk in the scheme documents.'),
    sourceSearch('Scheme documents', `${name} official SID KIM`, 'Read the scheme information and investment terms.'),
  ]
  if (position.type === 'other') return [sourceSearch('Investment documents', `${name} official investment information`, 'Confirm the investment identity and its risks.')]
  const { exchange } = normalizePosition(position)
  const links: ResearchLink[] = []
  if (supportsCompanyResearch({ ...position, exchange })) links.push({
    label: 'Company financials',
    url: screenerFallbackSearchUrl(`${name} ${exchange}`),
    description: 'Review earnings, cash flow, ownership and peers at the source.',
    kind: 'search',
  })
  if (exchange === 'NSE') links.push({ label: 'Exchange quote', url: `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(symbol)}`, description: 'Open the NSE quote and company disclosures.', kind: 'page' })
  else if (exchange === 'BSE') links.push(sourceSearch('Exchange quote', `site:bseindia.com ${name} ${symbol} quote`, 'Find the matching BSE security page.'))
  else links.push(sourceSearch('Company filings', `${name} ${exchange} investor relations official filings`, 'Find official reports for this listing.'))
  if (exchange && ['NSE', 'BSE', 'NASDAQ', 'NYSE', 'LSE'].includes(exchange)) links.push({ label: 'Price chart', url: `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(`${exchange}:${symbol}`)}`, description: 'Explore market price history on TradingView.', kind: 'page' })
  if (position.type === 'etf') links.push(sourceSearch('Issuer factsheet', `${name} official ETF factsheet tracking difference expense ratio`, 'Review the index, costs and tracking at the issuer.'))
  return links
}

/** `source` names the marketLinks label that answers the question; a question without one is for the investor alone. */
export function reviewQuestions(type: Position['type']): { id: string; text: string; source?: string }[] {
  if (type === 'mutual-fund') return [
    { id: 'mandate', text: 'Confirm the scheme, plan and investment mandate', source: 'Scheme factsheet' },
    { id: 'cost', text: 'Review fees, exit load and risk level', source: 'Costs and risk' },
    { id: 'risk', text: 'Check the benchmark and investment terms', source: 'Scheme documents' },
    { id: 'thesis', text: 'Revisit why this fund belongs in my portfolio' },
  ]
  if (type === 'etf') return [
    { id: 'index', text: 'Confirm the tracked index or underlying asset', source: 'Issuer factsheet' },
    { id: 'tracking', text: 'Review costs and tracking difference', source: 'Issuer factsheet' },
    { id: 'liquidity', text: 'Check liquidity on the exchange', source: 'Exchange quote' },
    { id: 'thesis', text: 'Revisit why I own this ETF' },
  ]
  if (type === 'other') return [
    { id: 'identity', text: 'Confirm the investment and its source documents', source: 'Investment documents' },
    { id: 'risk', text: 'Review costs, risks and liquidity', source: 'Investment documents' },
    { id: 'thesis', text: 'Record why I own it and what would change my view' },
  ]
  return [
    { id: 'results', text: 'Read the latest results and business updates', source: 'Company financials' },
    { id: 'cash', text: 'Check cash flow, debt and valuation', source: 'Company financials' },
    { id: 'ownership', text: 'Review ownership and disclosures', source: 'Exchange quote' },
    { id: 'thesis', text: 'Revisit the original reason to own this company' },
  ]
}
