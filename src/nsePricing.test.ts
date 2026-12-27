import './test/storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyNsePricing, loadNseInstrumentTypes, type NsePricingCandidate } from './nsePricing'
import { hasVerifiedNsePricing, needsInstrumentReview, normalizePosition, repairMisreadFunds } from './instruments'
import { loadFolios, loadSettings, saveFolios } from './store'
import { createWorkspaceArchive, parseWorkspaceArchive } from './workspaceArchive'
import { exportPortfolioCsv } from './investmentWorkspace'
import { parseSpreadsheetWithDiagnostics } from './spreadsheet'
import { quoteKey } from './valuation'
import { resolveYahooSymbol } from './live'
import { planStatementImport } from './accountStatements'
import type { Position } from './types'

const candidate: NsePricingCandidate = { exchange: 'NSE', type: 'stock', isin: 'INE467B01029', providerSymbol: 'TCS.NS' }
const imported = (): Position => normalizePosition({ id: 'bse-tcs', type: 'stock', ticker: '532540', name: 'TCS', exchange: 'BSE',
  isin: candidate.isin, quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 120, currency: 'INR', exchangeSource: 'explicit' })

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear() })

describe('verified NSE valuation preference', () => {
  it('preserves imported BSE details while routing current and historical quote identity to NSE', () => {
    const before = imported()
    const result = applyNsePricing(before, candidate)
    expect(result).toMatchObject({ ticker: before.ticker, exchange: 'BSE', providerSymbol: '532540.BO', quantity: 10, buyPrice: 100, invested: 1000 })
    expect(result.identityIssue).toBeUndefined()
    expect(hasVerifiedNsePricing(result)).toBe(true)
    expect(resolveYahooSymbol(result)).toBe('TCS.NS')
    expect(quoteKey(result)).toBe(quoteKey(normalizePosition({ ...before, ticker: 'TCS', exchange: 'NSE', providerSymbol: 'TCS.NS', identityIssue: undefined })))
    expect(quoteKey(result)).not.toBe(quoteKey(before))
  })

  it.each([
    { ...candidate, isin: 'INE009A01021' },
    { ...candidate, providerSymbol: 'TCS.BO' },
  ])('rejects incompatible security or venue %j', (mapping) => {
    expect(() => applyNsePricing(imported(), mapping)).toThrow('same ISIN')
  })

  it('round-trips the pricing source through browser storage, backups and CSV without replacing the import venue', () => {
    const result = applyNsePricing(imported(), candidate)
    const folios = [{ id: 'account', name: 'Account', importedAt: 1, positions: [result] }]
    saveFolios(folios)
    expect(loadFolios()[0].positions[0].pricingListing).toEqual(result.pricingListing)
    const archive = createWorkspaceArchive(folios, loadSettings(), [])
    expect(parseWorkspaceArchive(JSON.stringify(archive)).archive).toMatchObject({
      folios: [{ positions: [{ exchange: 'BSE', pricingListing: result.pricingListing }] }],
    })
    const csv = exportPortfolioCsv([result])
    const parsed = parseSpreadsheetWithDiagnostics(new TextEncoder().encode(csv).buffer as ArrayBuffer)
    expect(parsed.issues).toEqual([])
    expect(parsed.positions[0]).toMatchObject({ exchange: 'BSE', ticker: '532540', pricingListing: result.pricingListing })
    const tampered = JSON.parse(JSON.stringify(archive))
    tampered.folios[0].positions[0].pricingListing.isin = 'INE009A01021'
    expect(() => parseWorkspaceArchive(JSON.stringify(tampered))).toThrow('NSE pricing preference')
  })

  it('retains a verified preference on a same-ISIN account update, but never carries it to a different security', () => {
    const previous = applyNsePricing(imported(), candidate)
    const folios = [{ id: 'account', name: 'Account', importedAt: 1, statement: { id: 'old', fileName: 'old.csv', statementDate: '2026-10-28', completeness: 'complete' as const }, positions: [previous] }]
    const incoming = [imported(), { ...imported(), id: 'other', isin: 'INE009A01021' }]
    const plan = planStatementImport(folios, { operation: 'replace', accountId: 'account', expectedStatementId: 'old', complete: true, statementDate: '2026-10-29',
      preview: { id: 'new', fileName: 'new.csv', positions: incoming, duplicateCount: 0, unmatchedCount: 0, issues: [], rejectedCount: 0, createdAt: 1 } }, Date.parse('2026-10-30T06:00:00Z'))
    expect(plan.nextFolios[0].positions[0].pricingListing).toEqual(previous.pricingListing)
    expect(plan.nextFolios[0].positions[1].pricingListing).toBeUndefined()
  })

  it.each(['other', 'etf'] as const)('gives a holding imported as %s the type NSE lists for its exact ISIN', async (type) => {
    const unknown = normalizePosition({ ...imported(), type, exchangeSource: 'inferred', ticker: 'TCS', exchange: 'NSE', providerSymbol: undefined, identityIssue: undefined })
    expect(needsInstrumentReview(unknown)).toBe(true)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ candidates: [candidate] })))
    expect(await loadNseInstrumentTypes([unknown])).toEqual([candidate])
    const result = applyNsePricing(unknown, candidate)
    expect(result).toMatchObject({ type: 'stock', quantity: 10, invested: 1000 })
    expect(needsInstrumentReview(result)).toBe(false)
  })

  it('turns funds that were imported as stocks back into funds, and leaves real or reviewed listings alone', () => {
    const name = 'Quant Mid Cap Fund Direct Growth'
    const misread = normalizePosition({ id: 'fund', type: 'stock', ticker: name.toUpperCase(), name, quantity: 3, buyPrice: 100, invested: 300, lastPrice: 120, currency: 'INR' })
    expect(needsInstrumentReview(misread)).toBe(true)
    const [fund] = repairMisreadFunds([misread])
    expect(fund).toMatchObject({ id: 'fund', type: 'mutual-fund', ticker: name, quantity: 3, invested: 300, lastPrice: 120 })
    expect(needsInstrumentReview(fund)).toBe(false)
    const kept = [imported(), { ...misread, exchangeSource: 'explicit' as const }, normalizePosition({ ...misread, ticker: 'IIFL', name: 'India Infoline Growth' })]
    expect(repairMisreadFunds(kept)).toBe(kept)
  })

  it('only requests valid INR security ISINs', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ candidates: [candidate] }))
    vi.stubGlobal('fetch', fetcher)
    expect(await loadNseInstrumentTypes([{ ...imported(), isin: undefined }])).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
    expect(await loadNseInstrumentTypes([imported(), imported()])).toEqual([candidate])
    expect(fetcher).toHaveBeenCalledOnce()
    expect(String(fetcher.mock.calls[0][0])).toContain(candidate.isin)
  })

  it('rejects unavailable and ambiguous provider results instead of approving guessed matches', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 502 })))
    await expect(loadNseInstrumentTypes([imported()])).rejects.toThrow('could not be reached')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ candidates: [candidate, { ...candidate, providerSymbol: 'OTHER.NS' }] })))
    await expect(loadNseInstrumentTypes([imported()])).rejects.toThrow('invalid matches')
  })

})

describe('automatic NSE pricing preference', () => {
  beforeEach(() => vi.resetModules())

  it('maps a parsed BSE CSV by official ISIN without changing its imported financials or venue', async () => {
    const { preferNsePricing } = await import('./nsePricing')
    const csv = 'Symbol,Quantity,Average Price,Last Price,Exchange,ISIN\n532540,10,100,120,BSE,INE467B01029'
    const parsed = parseSpreadsheetWithDiagnostics(new TextEncoder().encode(csv).buffer as ArrayBuffer).positions
    const before = structuredClone(parsed[0])
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ candidates: [candidate] })))
    const [preferred] = await preferNsePricing(parsed)
    expect(preferred).toMatchObject({ ticker: before.ticker, exchange: 'BSE', providerSymbol: before.providerSymbol,
      isin: before.isin, quantity: 10, buyPrice: 100, invested: 1000, lastPrice: 120, currency: 'INR', pricingListing: candidate })
    expect(preferred.identityIssue).toBeUndefined()
    expect(resolveYahooSymbol(preferred)).toBe('TCS.NS')
    expect(parsed[0]).toEqual(before)
  })

  it('leaves BSE-only holdings on imported values and reuses verified no-match results for one hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { preferNsePricing } = await import('./nsePricing')
    const fetcher = vi.fn(async () => Response.json({ candidates: [] }))
    vi.stubGlobal('fetch', fetcher)
    const positions = [imported()]
    expect(await preferNsePricing(positions)).toBe(positions)
    vi.setSystemTime(Date.now() + 59 * 60_000)
    expect(await preferNsePricing(positions)).toBe(positions)
    expect(fetcher).toHaveBeenCalledOnce()
    expect(resolveYahooSymbol(positions[0])).toBeNull()
    vi.setSystemTime(Date.now() + 60_000)
    await preferNsePricing(positions)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('shares pending reference requests and reuses a completed exact match', async () => {
    const { preferNsePricing } = await import('./nsePricing')
    let release!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { release = resolve }))
    vi.stubGlobal('fetch', fetcher)
    const first = preferNsePricing([imported()])
    const second = preferNsePricing([{ ...imported(), id: 'another-account' }])
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    release(Response.json({ candidates: [candidate] }))
    expect((await first)[0].pricingListing).toMatchObject(candidate)
    expect((await second)[0].pricingListing).toMatchObject(candidate)
    await preferNsePricing([imported()])
    expect(fetcher).toHaveBeenCalledOnce()
  })

})
