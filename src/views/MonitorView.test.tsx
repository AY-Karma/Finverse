// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdingIdentity, MONITOR_STORAGE_KEY, type MonitorState } from '../monitor'
import { loadSettings } from '../store'
import { quoteKey } from '../valuation'
import type { useStore } from '../useStore'
import { MonitorView } from './MonitorView'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true } })
Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; this.dispatchEvent(new Event('close')) } })
const state = vi.hoisted(() => ({ store: {} as ReturnType<typeof useStore>, openHolding: (_identity: string) => {} }))
vi.mock('../useStore', () => ({ useStore: () => state.store }))
vi.mock('./MonitorNewsPanel', () => ({ MonitorNewsPanel: ({ selectedIdentity, selectedRevision, onOpenHolding, refreshControl }: { refreshControl: ReactNode; selectedIdentity: string; selectedRevision: number; onOpenHolding: (identity: string) => void }) => {
  state.openHolding = onOpenHolding
  return <section data-news-identity={selectedIdentity} data-news-revision={selectedRevision}>{refreshControl}</section>
} }))

let root: Root
let container: HTMLDivElement

async function renderWatch(hideValues = false) {
  const positions = ['UP', 'DOWN'].map((ticker) => ({
    id: ticker, ticker, name: ticker, type: 'stock' as const, quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100,
  }))
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify({ version: 1, alerts: [], events: [], rules: [
    { id: 'above', holding: 'UP', holdingId: 'UP', instrumentIdentity: holdingIdentity(positions[0]), condition: 'price_above', threshold: 110, active: true },
    { id: 'below', holding: 'DOWN', holdingId: 'DOWN', instrumentIdentity: holdingIdentity(positions[1]), condition: 'price_below', threshold: 90, active: true },
    { id: 'move', holding: 'UP', holdingId: 'UP', instrumentIdentity: holdingIdentity(positions[0]), condition: 'daily_move', threshold: 1, active: true },
  ] }))
  state.store = {
    positions, liveQuotes: {
      [quoteKey(positions[0])]: { price: 120, changePct: 10, at: Date.now(), source: 'yahoo' },
      [quoteKey(positions[1])]: { price: 80, changePct: -10, at: Date.now(), source: 'yahoo' },
    },
    settings: { ...loadSettings(), allowExternalData: true, hideValues },
    refreshNow: vi.fn(), marketDataRefreshing: false, marketDataResult: null,
  } as unknown as ReturnType<typeof useStore>
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await rerender()
}

async function rerender() {
  await act(async () => { root.render(<MonitorView onRequestImport={() => {}} />) })
}

async function clickButton(label: string) {
  const button = [...container.querySelectorAll<HTMLElement>('button, summary')].find((item) => item.textContent === label || item.getAttribute('aria-label') === label)!
  expect(button).toBeDefined()
  await act(async () => { button.click() })
}

async function restoreSaved(change: (saved: MonitorState & { version: number }) => void) {
  const saved = JSON.parse(localStorage.getItem(MONITOR_STORAGE_KEY)!)
  change(saved)
  localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify(saved))
  await act(async () => { window.dispatchEvent(new Event('finverse:monitor-restored')) })
}

function expectPrivateWatch() {
  expect(container.textContent).not.toMatch(/\bUP\b|\bDOWN\b|Daily move up|Daily move down|Price is above|Price is below|10\.00%|120\.00|80\.00/)
  const labels = [...container.querySelectorAll('[aria-label], [title]')].map(element => `${element.getAttribute('aria-label') || ''} ${element.getAttribute('title') || ''}`).join(' ')
  expect(labels).not.toMatch(/\bUP\b|\bDOWN\b/)
  expect(container.querySelector('[data-tone="up"], [data-tone="down"], [data-trend="up"], [data-trend="down"]')).toBeNull()
  expect(container.querySelector('.mp-rule-condition svg')).toBeNull()
  expect(container.querySelector('.mp-rule-list')?.innerHTML).not.toMatch(/Price above|Price below|Daily move exceeds/)
}

afterEach(async () => {
  if (root) await act(async () => { root.unmount() })
  container?.remove()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('single-page Monitor', () => {
  it('shows a sample calendar, not the live one, before a portfolio exists', async () => {
    state.store = { positions: [], liveQuotes: {}, settings: { ...loadSettings(), allowExternalData: true }, refreshNow: vi.fn() } as unknown as ReturnType<typeof useStore>
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const importHoldings = vi.fn()
    await act(async () => root.render(<MonitorView onRequestImport={importHoldings} />))
    expect(container.querySelector('[data-news-identity]')).toBeNull()
    expect(container.querySelector('.mp-monitor-own')).toBeNull()
    expect(container.querySelector('#monitor-calendar')).toBeNull()
    const sample = container.querySelector('.portfolio-welcome--monitor .portfolio-welcome-days')!
    expect(sample.closest('[aria-hidden="true"]')).not.toBeNull()
    // Nothing in it can be taken for a real date or tapped.
    expect(sample.textContent).not.toMatch(/\d (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|20\d\d/)
    expect(sample.querySelector('a, button')).toBeNull()
    const directImport = container.querySelector<HTMLButtonElement>('.portfolio-welcome-import button')!
    expect(directImport.textContent).toBe('Import portfolio')
    await act(async () => { directImport.click() })
    expect(importHoldings).toHaveBeenCalledOnce()
    expect(state.store.refreshNow).not.toHaveBeenCalled()

    state.store.positions = [{ id: 'imported', ticker: 'TCS', name: 'TCS', type: 'stock', quantity: 1, buyPrice: 100, invested: 100, lastPrice: 100 }]
    await rerender()
    expect(container.querySelector('.portfolio-welcome')).toBeNull()
    expect(container.querySelector('[data-news-identity]')).not.toBeNull()
    expect(container.querySelector('#monitor-reminders')).not.toBeNull()
  })

  it('ignores a remembered calendar tab', async () => {
    sessionStorage.setItem('finverse:monitor-calendar-tab', 'company')
    window.location.hash = '#monitor-company'
    await renderWatch()
    expect(container.querySelector('#monitor-calendar h2')?.textContent).toBe('Economic calendar')
    window.location.hash = ''
  })

  it('opens company details from news, starts a reminder there and closes them when masking is enabled', async () => {
    await renderWatch()
    await act(async () => state.openHolding(holdingIdentity(state.store.positions[0])))
    await clickButton('Remind me')
    const form = container.querySelector<HTMLDialogElement>('[aria-labelledby="mp-reminder-title"]')!
    expect(form.open).toBe(true)
    expect(form.querySelector('select')?.value).toBe('UP')
    await act(async () => state.openHolding(holdingIdentity(state.store.positions[0])))
    expect(container.querySelector('.mp-company-dialog')).not.toBeNull()
    state.store.settings = { ...state.store.settings, hideValues: true }
    await rerender()
    expect(container.querySelector('.mp-company-dialog')).toBeNull()
    expect(form.open).toBe(false)
    expectPrivateWatch()
  })

  it('puts what needs a look first: triggered watches at the top and a count beside each title', async () => {
    await renderWatch()
    await restoreSaved(saved => {
      saved.rules = [
        { ...saved.rules[0], id: 'paused', active: false },
        { ...saved.rules[0], id: 'far', threshold: 500 },
        { ...saved.rules[0], id: 'near', threshold: 121 },
        { ...saved.rules[1], id: 'hit' },
      ]
      saved.events = [
        { id: 'late', holding: 'UP', holdingId: 'UP', title: 'Late', date: '2000-01-01', kind: 'Reminder', reminder: true },
        { id: 'later', holding: 'UP', holdingId: 'UP', title: 'Later', date: '2099-01-01', kind: 'Reminder', reminder: true },
      ]
    })
    const rows = () => [...container.querySelectorAll('.mp-rule-row')].map((row) => row.querySelector('.mp-rule-state')?.textContent ?? row.querySelector('.mp-rule-gap')?.textContent)
    expect(rows()).toEqual(['Triggered', '0.8% away', '316.7% away', 'Paused'])
    const counts = () => [...container.querySelectorAll('.mp-head-count')].map((count) => count.textContent)
    expect(counts()).toEqual(['1 triggered', '1 due'])
    expect(container.querySelector('.mp-paused')).toBeNull()

    // Masked, neither the count nor the order may reveal which watch triggered.
    state.store.settings = { ...state.store.settings, hideValues: true }
    await rerender()
    expect(rows()).toEqual(['Paused', undefined, undefined, undefined])
    expect(counts()).toEqual(['1 due'])
    expect(container.querySelector('.mp-section-links')?.textContent).toBe('WatchesReminders1CalendarNews')
  })

  it('lists five watches until asked for the rest', async () => {
    await renderWatch()
    await restoreSaved(saved => { saved.rules = Array.from({ length: 7 }, (_, index) => ({ ...saved.rules[0], id: `rule-${index}`, threshold: 200 + index })) })
    expect(container.querySelectorAll('.mp-rule-row')).toHaveLength(5)
    await clickButton('Show all 7 watches')
    expect(container.querySelectorAll('.mp-rule-row')).toHaveLength(7)
    await clickButton('Show fewer watches')
    expect(container.querySelectorAll('.mp-rule-row')).toHaveLength(5)
  })

  it('sends new watch alerts to notifications', async () => {
    await renderWatch()
    const saved = JSON.parse(localStorage.getItem(MONITOR_STORAGE_KEY)!) as MonitorState
    expect(saved.alerts.filter((alert) => alert.state === 'open')).toHaveLength(3)
    expect(container.querySelector('.mp-toast-message')?.textContent).toBe('3 watch alerts added to notifications.')
  })

  it('keeps local rules and reminders accessible while external data is off', async () => {
    await renderWatch()
    state.store.settings = { ...state.store.settings, allowExternalData: false }
    await rerender()
    expect(container.querySelector('.mp-paused')?.textContent).toContain('Market data paused')
    expect([...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.getAttribute('aria-label') === 'Refresh prices and news')?.disabled).toBe(true)
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Add reminder"]')?.disabled).toBe(false)
    expect(container.querySelector('.mp-rule-list')?.textContent).toContain('UP')
  })

  it('deletes only the selected inactive reminder and keeps it deleted after remounting', async () => {
    await renderWatch()
    await restoreSaved(saved => {
      saved.events = [
        { id: 'remove', holding: 'UP', holdingId: 'UP', title: 'Old results reminder', date: '2000-01-01', kind: 'Reminder', reminder: false },
        { id: 'keep-inactive', holding: 'DOWN', holdingId: 'DOWN', title: 'Inactive dividend reminder', date: '2000-01-02', kind: 'Reminder', reminder: false },
        { id: 'keep-active', holding: 'UP', holdingId: 'UP', title: 'Active review reminder', date: '2099-01-01', kind: 'Reminder', reminder: true },
      ]
    })
    await clickButton('Inactive reminders')
    await clickButton('Delete inactive reminder: Old results reminder')
    const remaining = JSON.parse(localStorage.getItem(MONITOR_STORAGE_KEY)!).events
    expect(remaining.map((event: { id: string }) => event.id)).toEqual(['keep-inactive', 'keep-active'])
    expect(remaining.find((event: { id: string }) => event.id === 'keep-active').reminder).toBe(true)
    expect(container.textContent).not.toContain('Old results reminder')
    expect(container.textContent).toContain('Reminder deleted.')

    await act(async () => { root.unmount() })
    root = createRoot(container)
    await rerender()
    expect(container.textContent).not.toContain('Old results reminder')
    expect(container.querySelector('.pa-inactive-reminders')?.textContent).toContain('Inactive dividend reminder')
    expect(container.querySelector('.mp-personal-reminders')?.textContent).toContain('Active review reminder')
    expect(container.querySelector('.mp-personal-reminders .mp-reminder-delete')).toBeNull()
  })

  it('keeps an inactive reminder visible when deletion cannot be saved', async () => {
    await renderWatch()
    await restoreSaved(saved => {
      saved.events = [{ id: 'remove', holding: 'UP', holdingId: 'UP', title: 'Old results reminder', date: '2000-01-01', kind: 'Reminder', reminder: false }]
    })
    await clickButton('Inactive reminders')
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage full') })
    try {
      await clickButton('Delete inactive reminder: Old results reminder')
      expect(container.querySelector('.pa-inactive-reminders')?.textContent).toContain('Old results reminder')
      expect(container.textContent).toContain('Reminder could not be deleted. Free browser storage and try again.')
      expect(JSON.parse(localStorage.getItem(MONITOR_STORAGE_KEY)!).events[0].id).toBe('remove')
    } finally { write.mockRestore() }
  })

  it('routes same-symbol companies by the holding listing rather than ticker alone', async () => {
    await renderWatch()
    const base = state.store.positions[0]
    const airline = { ...base, id: 'airline', ticker: 'AAL', name: 'American Airlines', exchange: 'NASDAQ' as const }
    const miner = { ...base, id: 'miner', ticker: 'AAL', name: 'Anglo American plc', exchange: 'LSE' as const }
    state.store.positions = [airline, miner]
    state.store.liveQuotes = {}
    await restoreSaved(saved => { saved.rules = []; saved.alerts = [] })
    await rerender()
    for (const holding of [airline, miner]) {
      await act(async () => state.openHolding(holdingIdentity(holding)))
      await clickButton('Related news')
      expect(container.querySelector('[data-news-identity]')?.getAttribute('data-news-identity')).toBe(holdingIdentity(holding))
    }
  })
})

describe('Monitor privacy', () => {
  it('redacts reminders and rule labels without changing saved records', async () => {
    await renderWatch()
    await restoreSaved(saved => { saved.events = [{ id: 'reminder', holding: 'UP', holdingId: 'UP', title: 'Review UP tomorrow', date: '2099-01-01', kind: 'Reminder', reminder: true }] })
    const saved = localStorage.getItem(MONITOR_STORAGE_KEY)
    state.store.settings = { ...state.store.settings, hideValues: true }
    await rerender()
    expectPrivateWatch()
    expect(container.textContent).not.toContain('Review UP tomorrow')
    expect(localStorage.getItem(MONITOR_STORAGE_KEY)).toBe(saved)
    state.store.settings = { ...state.store.settings, hideValues: false }
    await rerender()
    expect(container.textContent).toContain('Review UP tomorrow')
    expect(container.querySelector('.mp-rule-condition svg')).not.toBeNull()
  })

  it('starts masked without naming holdings in the alert announcement', async () => {
    await renderWatch(true)
    expectPrivateWatch()
    expect(container.querySelector('.mp-toast-message')?.textContent).toBe('3 watch alerts added to notifications.')
  })
})
