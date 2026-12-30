import { describe, expect, it } from 'vitest'
import { investmentWorkspace } from './investmentWorkspace'
import { applySipEstimates, reconcileSipImports } from './sipHoldings'
import type { SipPlan } from './sipPlans'
import type { Folio, Position } from './types'

const schemeName = 'Parag Parikh Flexi Cap Fund Direct Growth'
const schemeCode = 122639
const fund: Position = {
  id: 'ppfas', ticker: 'PPFAS', name: schemeName, type: 'mutual-fund', quantity: 100,
  buyPrice: 100, invested: 10_000, lastPrice: 100, currency: 'INR',
  mfScheme: { code: schemeCode, name: schemeName, source: 'confirmed' },
}
const plan: SipPlan = {
  id: 'sip-1', schemeCode, schemeName, amount: 5_000, day: 5, start: '2026-12-05',
  provider: 'groww', method: 'Provider AutoPay', paused: false,
  instalments: [{
    date: '2026-11-05', status: 'recorded', amount: 5_000, navDate: '2026-11-05',
    nav: 100, units: 50, added: true,
  }],
}

function folio(
  statementId: string,
  statementDate: string,
  quantity: number,
  previous?: { statementId: string; statementDate: string; quantity: number },
): Folio {
  return {
    id: 'account-1', name: 'Broker account', importedAt: Date.parse(`${statementDate}T10:00:00Z`),
    positions: [{ ...fund, quantity }],
    statement: { id: statementId, fileName: 'cas.pdf', statementDate, completeness: 'complete' },
    ...(previous ? {
      previousRevision: {
        statement: { id: previous.statementId, fileName: 'cas.pdf', statementDate: previous.statementDate, completeness: 'complete' },
        importedAt: Date.parse(`${previous.statementDate}T10:00:00Z`),
        positions: [{ ...fund, quantity: previous.quantity }],
      },
    } : {}),
  }
}

describe('SIP claims across account report revisions', () => {
  it('does not add an already imported SIP again when a newer report has the same cumulative units', () => {
    const firstImport = folio('statement-1', '2026-11-10', 150, {
      statementId: 'statement-0', statementDate: '2026-10-31', quantity: 100,
    })
    const [claimed] = reconcileSipImports([plan], [firstImport])
    expect(claimed.instalments?.[0]).toMatchObject({ imported: { accountId: 'account-1' } })

    const newerImport = folio('statement-2', '2026-11-20', 150, {
      statementId: 'statement-1', statementDate: '2026-11-10', quantity: 150,
    })
    const [continued] = reconcileSipImports([claimed], [newerImport])
    expect(continued.instalments?.[0]).toMatchObject({ imported: { accountId: 'account-1' } })

    const holdings = applySipEstimates(investmentWorkspace.prepareHoldings([newerImport]), [continued])
    expect(holdings.positions[0].quantity).toBe(150)
    expect(holdings.positions[0]).not.toHaveProperty('sipEstimate')
  })
})
