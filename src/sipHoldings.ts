import type { Folio, Position } from './types'
import type { PreparedHoldings } from './investmentWorkspace'
import { SIP_STAMP_DUTY_RATE, istToday, type SipImportReview, type SipInstalment, type SipPlan } from './sipPlans'

type Recorded = Extract<SipInstalment, { status: 'recorded' }>
const holdsScheme = (positions: Position[], code: number) => positions.some((position) => position.type === 'mutual-fund' && position.mfScheme?.code === code)
const statementDay = (statementDate: string | null | undefined, importedAt: number) => statementDate ?? istToday(importedAt)
const unitsOf = (positions: Position[], code: number) => positions.reduce((total, position) => total + (position.type === 'mutual-fund' && position.mfScheme?.code === code ? position.quantity : 0), 0)
const roundUnits = (units: number) => Math.round(units * 1000) / 1000
const importId = (folio: Folio) => folio.statement?.id ?? `legacy:${folio.id}:${folio.importedAt}`

/** The newest statement date among imports holding this scheme. */
export function sipImportCoverage(folios: Folio[], code: number): string | null {
  return folios.filter((folio) => holdsScheme(folio.positions, code))
    .map((folio) => statementDay(folio.statement?.statementDate, folio.importedAt))
    .reduce<string | null>((latest, date) => !latest || date > latest ? date : latest, null)
}

/** Recorded instalments that are not in a current account import. */
function pendingSipInstalments(plan: SipPlan): Recorded[] {
  return (plan.instalments ?? []).flatMap((item) => item.status === 'recorded' && !item.imported ? [item] : [])
}

export type SipEntryState = 'estimate' | 'added' | 'in-import' | 'matched' | 'review'
export interface SipEntry extends Recorded {
  planId: string
  state: SipEntryState
  reviewAccountId?: string
  reviewImportId?: string
  reviewStatementDate?: string
  reviewFolioName?: string
}

export interface SipImportQuestion extends SipImportReview { folioName: string; date: string }

/** Finds account revisions that need the user to decide whether an allotment is in the import. */
export function sipImportQuestions(plans: SipPlan[], folios: Folio[]): SipImportQuestion[] {
  const result: SipImportQuestion[] = []
  for (const plan of plans) for (const item of plan.instalments ?? []) {
    if (item.status !== 'recorded' || item.imported) continue
    const candidates = folios.filter((folio) => {
      if (!holdsScheme(folio.positions, plan.schemeCode)) return false
      return statementDay(folio.statement?.statementDate, folio.importedAt) >= item.navDate
    })
    for (const folio of candidates) {
      const statementDate = statementDay(folio.statement?.statementDate, folio.importedAt)
      const id = importId(folio)
      const alreadyAnswered = item.review?.some((answer) => answer.accountId === folio.id && answer.importId === id)
      if (!alreadyAnswered) result.push({ accountId: folio.id, importId: id, statementDate, folioName: folio.name, date: item.date })
    }
  }
  return result
}

/** Rows for the fund ledger: estimates, user-added estimates, actual imports and review questions. */
export function sipEntriesForFund(plans: SipPlan[], folios: Folio[], code: number): SipEntry[] {
  const plan = plans.find((item) => item.schemeCode === code)
  if (!plan) return []
  const questions = sipImportQuestions([plan], folios)
  const coverage = sipImportCoverage(folios, code)
  return (plan.instalments ?? []).flatMap((item): SipEntry[] => {
    if (item.status !== 'recorded') return []
    const question = questions.find((candidate) => candidate.date === item.date)
    const covered = !!item.imported
    // Only instalments the latest import brought in stay listed; older ones are part of the imported entry.
    if (item.imported && (item.imported.importId
      ? !folios.some((folio) => folio.id === item.imported!.accountId && importId(folio) === item.imported!.importId)
      : item.imported.statementDate !== coverage)) return []
    const state: SipEntryState = question ? 'review' : item.imported?.units ? 'matched' : covered ? 'in-import' : item.added ? 'added' : 'estimate'
    return [{ ...item, planId: plan.id, state, ...(question ? { reviewAccountId: question.accountId, reviewImportId: question.importId, reviewStatementDate: question.statementDate, reviewFolioName: question.folioName } : {}) }]
  }).reverse()
}

/** Adds only estimates the user chose, until a matched import takes them over. */
export function applySipEstimates(holdings: PreparedHoldings, plans: SipPlan[]): PreparedHoldings {
  if (!plans.length) return holdings
  let changed = false
  const positions = holdings.positions.map((position) => {
    const code = position.type === 'mutual-fund' ? position.mfScheme?.code : undefined
    const plan = code ? plans.find((item) => item.schemeCode === code) : undefined
    if (!plan || !code) return position
    const since = sipImportCoverage(holdings.folios, code)
    const pending = pendingSipInstalments(plan).filter((item) => item.added)
    if (!pending.length) return position
    changed = true
    const units = Math.round(pending.reduce((total, item) => total + item.units, 0) * 1000) / 1000
    const amount = pending.reduce((total, item) => total + item.amount, 0)
    const quantity = Math.round((position.quantity + units) * 1e6) / 1e6
    const invested = position.invested + amount
    return { ...position, quantity, invested, buyPrice: invested / quantity, sipEstimate: { units, amount, instalments: pending.length, since } }
  })
  return changed ? { ...holdings, positions } : holdings
}

/** Claims instalments only from a unit rise in the same account, or releases claims whose import disappeared. */
export function reconcileSipImports(plans: SipPlan[], folios: Folio[]): SipPlan[] {
  let changed = false
  const result = plans.map((plan) => {
    if (!plan.instalments?.length) return plan
    const coverage = sipImportCoverage(folios, plan.schemeCode)
    let instalments = plan.instalments.map((item): SipInstalment => {
      if (item.status !== 'recorded' || !item.imported) return item
      if (!item.imported.accountId || !item.imported.importId) {
        // Claims from older versions name no account; they are released once no import is as recent as the one that made them.
        if (!coverage || item.imported.statementDate <= coverage) return item
        const { imported: _undone, ...estimate } = item
        return estimate
      }
      const account = folios.find((folio) => folio.id === item.imported!.accountId)
      if (!account) {
        const { imported: _removed, ...estimate } = item
        return estimate
      }
      const currentId = importId(account)
      const carried = item.imported.carriedImportIds ?? []
      if (currentId === item.imported.importId || carried.includes(currentId)) return item
      const previousId = account.previousRevision?.statement.id
      if (previousId && (previousId === item.imported.importId || carried.includes(previousId))) {
        return { ...item, imported: { ...item.imported, statementDate: statementDay(account.statement?.statementDate, account.importedAt), carriedImportIds: [...new Set([...carried, currentId])].slice(-100) } }
      }
      const { imported: _removed, ...estimate } = item
      return estimate
    })
    const claims = new Map<string, { folio: Folio; matchedUnits?: number; ambiguous?: boolean }>()
    for (const folio of folios) {
      if (!folio.previousRevision || !holdsScheme(folio.positions, plan.schemeCode)) continue
      const id = importId(folio)
      const date = statementDay(folio.statement?.statementDate, folio.importedAt)
      const previousDate = statementDay(folio.previousRevision.statement.statementDate, folio.previousRevision.importedAt)
      const rise = unitsOf(folio.positions, plan.schemeCode) - unitsOf(folio.previousRevision.positions, plan.schemeCode)
      // Units this import already explained cannot explain another instalment.
      const used = instalments.reduce((total, item) => total + (item.status === 'recorded' && item.imported?.accountId === folio.id && item.imported.importId === id ? item.imported.units ?? item.units : 0), 0)
      let remaining = roundUnits(rise - used)
      const eligible = instalments.filter((item): item is Recorded => item.status === 'recorded' && !item.imported && item.navDate <= date
        && !item.review?.some((answer) => answer.accountId === folio.id && answer.importId === id))
        .sort((a, b) => a.navDate.localeCompare(b.navDate) || a.date.localeCompare(b.date))
      // Instalments allotted between the two statements explain the rise first; ones an earlier import missed take what is left.
      const between = eligible.filter((item) => item.navDate > previousDate)
      const candidates = [...between, ...eligible.filter((item) => item.navDate <= previousDate)]
      const only = between.length === 1 ? between[0] : candidates.length === 1 ? candidates[0] : undefined
      for (const item of candidates) {
        if (remaining + 1e-9 < item.units * .99) continue
        const matched = item === only && !used && Math.abs(remaining - item.units) / item.units <= .01
        claims.set(item.date, claims.has(item.date) ? { folio, ambiguous: true } : { folio, ...(matched ? { matchedUnits: remaining } : {}) })
        remaining = roundUnits(remaining - item.units)
      }
    }
    instalments = instalments.map((item) => {
      if (item.status !== 'recorded' || item.imported) return item
      const claim = claims.get(item.date)
      if (!claim || claim.ambiguous) return item
      const units = claim.matchedUnits
      const { review: _review, ...rest } = item
      return { ...rest, imported: { accountId: claim.folio.id, importId: importId(claim.folio), statementDate: statementDay(claim.folio.statement?.statementDate, claim.folio.importedAt), ...(units ? { units, nav: Math.round(item.amount * (1 - SIP_STAMP_DUTY_RATE) / units * 10000) / 10000 } : {}) } }
    })
    if (!instalments.some((item, index) => item !== plan.instalments![index])) return plan
    changed = true
    return { ...plan, instalments }
  })
  return changed ? result : plans
}

/** Record the user's answer. A "not yet" answer is scoped to this revision and is asked again on a newer import. */
export function answerSipImport(plan: SipPlan, date: string, review: SipImportReview, yes: boolean): SipPlan {
  let changed = false
  const instalments = (plan.instalments ?? []).map((item): SipInstalment => {
    if (item.status !== 'recorded' || item.date !== date || item.imported) return item
    changed = true
    if (yes) {
      const { review: _review, ...rest } = item
      return { ...rest, imported: review }
    }
    const answers = [...(item.review ?? []).filter((answer) => answer.accountId !== review.accountId), review]
    return { ...item, review: answers }
  })
  return changed ? { ...plan, instalments } : plan
}
