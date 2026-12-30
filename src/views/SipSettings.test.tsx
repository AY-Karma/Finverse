// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MONITOR_STORAGE_KEY } from '../monitor'
import { loadSettings } from '../store'
import type { Position } from '../types'
import type { useStore } from '../useStore'
import { SipSettings } from './SipSettings'

const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore> }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('./FundSchemeReview', () => ({ FundSchemeReview: () => <details className="fund-review"><summary>Mutual-fund schemes</summary>Scheme review</details> }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const schemeName = 'Parag Parikh Flexi Cap Fund Direct Plan Growth'
const confirmed: Position = { id: 'pp', ticker: 'PPFAS', name: schemeName, type: 'mutual-fund', quantity: 10, buyPrice: 80, invested: 800, lastPrice: 90, currency: 'INR', mfScheme: { code: 122639, name: schemeName, source: 'confirmed' } }
const pending: Position = { ...confirmed, id: 'mid', name: 'Motilal Oswal Midcap Fund', mfScheme: undefined }

let root: Root
let container: HTMLDivElement
const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === text)
/** Opens a SIP row, which holds its history and actions. */
const openPlan = () => act(async () => container.querySelector<HTMLButtonElement>('.sip-plan-toggle[aria-expanded="false"]')!.click())
const saved = () => JSON.parse(localStorage.getItem(MONITOR_STORAGE_KEY) ?? '{}').sipPlans

async function render(positions: Position[], hideValues = false, folios: ReturnType<typeof folioFixture>[] = [], readOnly = false) {
  state.store = {
    positions, folios, liveQuotes: {}, settings: { ...loadSettings(), allowExternalData: true, hideValues },
    refreshNow: vi.fn(), marketDataRefreshing: false, marketDataResult: null, workspaceReadOnly: readOnly,
  } as unknown as ReturnType<typeof useStore>
  await act(async () => root.render(<section className="holdings-manage"><SipSettings /></section>))
}

const folioFixture = (statementDate: string | null, id = 'new-import') => ({
  id: 'account-1', name: 'Main account', importedAt: Date.parse('2026-11-10T10:00:00Z'), positions: [confirmed],
  statement: { id, fileName: 'cas.pdf', statementDate, completeness: 'complete' as const },
  previousRevision: { statement: { id: 'previous', fileName: 'cas.pdf', statementDate: '2026-10-31', completeness: 'complete' as const }, importedAt: Date.parse('2026-10-31T10:00:00Z'), positions: [confirmed] },
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-22T06:00:00Z'))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals()
})

it('tracks a SIP for an imported fund, saves it and keeps it across reloads', async () => {
  await render([confirmed, pending])
  await act(async () => button('Track your first SIP')!.click())
  const amount = container.querySelector<HTMLInputElement>('[data-sip-amount]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(amount, '5,000')
    amount.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe('2026-12-05')
  await act(async () => container.querySelector('form')!.requestSubmit())
  expect(saved()).toEqual([expect.objectContaining({ schemeCode: 122639, schemeName, amount: 5000, day: 5, start: '2026-12-05', provider: 'groww', paused: false })])
  expect(container.querySelector('.sip-plan-context')!.textContent).toBe('Next 5 Dec')
  await openPlan()
  expect(container.querySelector('.sip-plan-terms')!.textContent).toBe('Groww · Every 5th · NAV est. 7 Dec')
  expect(container.querySelector('.sip-schemes .listing-review-copy')!.textContent).toBe('Recurring SIPs1 SIP tracked · ₹5,000 / month')

  await act(async () => root.unmount())
  root = createRoot(container)
  await render([confirmed])
  expect(container.querySelector('.sip-plan strong')!.textContent).toBe(schemeName)
})

it('skips one instalment, pauses, resumes and removes tracking', async () => {
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 5, start: '2026-12-05', provider: 'zerodha', method: 'Provider AutoPay', paused: false },
  ] }))
  await act(async () => root.unmount())
  root = createRoot(container)
  await render([confirmed])
  await openPlan()
  await act(async () => button('Skip next')!.click())
  expect(container.querySelector('.sip-plan-context')!.textContent).toBe('Skipped 5 Dec → Next 5 Jan 2027')
  expect(saved()[0].skipDate).toBe('2026-12-05')
  await act(async () => button('Pause')!.click())
  await act(async () => button('Resume')!.click())
  expect(saved()[0].skipDate).toBe('2026-12-05')
  await act(async () => button('Undo skip')!.click())
  expect(saved()[0].skipDate).toBeUndefined()
  await act(async () => button('Pause')!.click())
  expect(container.querySelector('.sip-plan-context')!.textContent).toBe('Paused')
  expect(container.querySelector('.sip-schemes .listing-review-copy')!.textContent).toBe('Recurring SIPs1 SIP tracked · 1 paused · ₹0 / month')
  await act(async () => button('Resume')!.click())
  await act(async () => button('Remove')!.click())
  await act(async () => button('Remove tracking')!.click())
  expect(saved()).toEqual([])
  expect(container.textContent).toContain('SIP tracking removed.')
})

it.each([
  ['an instalment still waiting for its NAV', { start: '2026-11-20', day: 20 }],
  ['a skipped instalment', { start: '2026-12-05', day: 5, skipDate: '2026-12-05' }],
])('keeps %s when the SIP is saved without a date change', async (_label, schedule) => {
  const plan = { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, provider: 'zerodha', method: 'Provider AutoPay', paused: false, ...schedule }
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [plan] }))
  await render([confirmed])
  await openPlan()
  await act(async () => button('Edit')!.click())
  await act(async () => container.querySelector('form')!.requestSubmit())
  if (_label === 'an instalment still waiting for its NAV') {
    expect(saved()[0]).toMatchObject({ start: '2026-12-20', pending: [{ date: '2026-11-20', amount: 5000, skipped: false }] })
  } else expect(saved()[0]).toMatchObject(schedule)
})

it('asks in place when an import has no SIP unit rise, persists Not yet, and honors hidden values and read-only', async () => {
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 5, start: '2026-12-05', provider: 'zerodha', method: 'Provider AutoPay', paused: false,
      instalments: [{ date: '2026-11-05', status: 'recorded', amount: 5000, navDate: '2026-11-05', nav: 100, units: 50, added: true }] },
  ] }))
  await render([confirmed], false, [folioFixture('2026-11-10')])
  expect(container.textContent).toContain('Is your 5 Nov SIP in Main account?')
  await act(async () => button('Not yet')!.click())
  expect(saved()[0].instalments[0].review).toEqual([{ accountId: 'account-1', importId: 'new-import', statementDate: '2026-11-10' }])
  await act(async () => root.unmount())
  root = createRoot(container)
  await render([confirmed], true, [folioFixture('2026-11-10')])
  expect(container.textContent).not.toContain('Main account')
  expect(container.textContent).not.toContain('5 Nov SIP')
  await render([confirmed], false, [folioFixture('2026-11-10')])
  expect(container.querySelector('.sip-import-question')).toBeNull()
  const newer = folioFixture('2026-11-12', 'newer-import')
  await render([confirmed], false, [newer], true)
  expect(container.querySelectorAll<HTMLButtonElement>('.sip-import-question button').length).toBe(2)
  expect([...container.querySelectorAll<HTMLButtonElement>('.sip-import-question button')].every((control) => control.disabled)).toBe(true)
})

it('asks about an import only under the SIP it concerns', async () => {
  const instalments = [{ date: '2026-11-05', status: 'recorded', amount: 5000, navDate: '2026-11-05', nav: 100, units: 50 }]
  const sip = { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 5, start: '2026-12-05', provider: 'zerodha', method: 'Provider AutoPay', paused: false, instalments }
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [sip, { ...sip, id: 'p2', schemeCode: 1, schemeName: 'Another Fund' }] }))
  await render([confirmed], false, [folioFixture('2026-11-10')])
  expect(container.querySelectorAll('.sip-plan')).toHaveLength(2)
  expect(container.querySelectorAll('.sip-import-question')).toHaveLength(1)
})

it('freezes a waiting instalment when skipping the next scheduled date', async () => {
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 20, start: '2026-11-20', provider: 'zerodha', method: 'Provider AutoPay', paused: false },
  ] }))
  await render([confirmed])
  await openPlan()
  await act(async () => button('Skip next')!.click())
  expect(saved()[0]).toMatchObject({ skipDate: '2026-12-20', start: '2026-12-20', pending: [{ date: '2026-11-20', amount: 5000, skipped: false }] })
})

it('mentions added units when removing a plan and omits the detail when there are none', async () => {
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 5, start: '2026-12-05', provider: 'zerodha', method: 'Provider AutoPay', paused: false,
      instalments: [{ date: '2026-11-05', status: 'recorded', amount: 5000, navDate: '2026-11-05', nav: 100, units: 50, added: true }] },
  ] }))
  await render([confirmed])
  await openPlan()
  await act(async () => button('Remove')!.click())
  expect(container.querySelector('.sip-delete')?.textContent).toContain('50 units from holdings')
  await act(async () => button('Keep SIP')!.click())
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 5, start: '2026-12-05', provider: 'zerodha', method: 'Provider AutoPay', paused: false },
  ] }))
  await act(async () => root.unmount())
  root = createRoot(container)
  await render([confirmed])
  await openPlan()
  await act(async () => button('Remove')!.click())
  expect(container.querySelector('.sip-delete')?.textContent).not.toContain('units from holdings')
})

it('labels a tracked SIP whose fund is no longer held, and hides everything when values are hidden', async () => {
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 999, schemeName: 'Sold Fund Direct Growth', amount: 1000, day: 10, start: '2026-12-10', provider: 'amc', method: 'Manual payment', paused: false },
  ] }))
  await render([confirmed])
  expect(container.querySelector('.sip-plan-name')!.textContent).toContain('Not in current holdings')
  await render([confirmed], true)
  expect(container.querySelector('.sip-hidden')).not.toBeNull()
  expect(container.textContent).not.toContain('Sold Fund')
})

it('keeps history and actions inside the row until it is opened', async () => {
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, rules: [], events: [], alerts: [], sipPlans: [
    { id: 'p1', schemeCode: 122639, schemeName, amount: 5000, day: 20, start: '2026-11-20', provider: 'zerodha', method: 'Provider AutoPay', paused: false,
      instalments: [{ date: '2026-10-20', status: 'recorded', amount: 5000, navDate: '2026-10-20', nav: 100, units: 50 }] },
  ] }))
  await render([confirmed])
  expect(container.querySelector('.sip-plan')!.textContent).toBe(`${schemeName}₹5,000Next 20 Dec`)
  await openPlan()
  expect([...container.querySelectorAll('.sip-history li')].map((item) => item.textContent)).toEqual(['20 NovWaiting for NAV', '20 Oct₹5,000NAV ₹100.00+50 units est.'])
  expect(button('Edit')).toBeDefined()
})
