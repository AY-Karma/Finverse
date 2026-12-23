// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MonitorRule } from '../monitor'
import type { MonitorController } from '../useMonitor'
import type { Position } from '../types'
import { ResearchWatchRules } from './ResearchWatchRules'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

vi.mock('../useStore', () => ({ useStore: () => ({ liveQuotes: {}, workspaceReadOnly: false }) }))

const position: Position = { id: 'hdfc', ticker: 'HDFCBANK', name: 'HDFC Bank', type: 'stock', quantity: 1, buyPrice: 700, lastPrice: 846, invested: 700 }
const rule = (overrides: Partial<MonitorRule> = {}): MonitorRule => ({ id: 'r1', holding: 'HDFC Bank', holdingId: 'hdfc', instrumentIdentity: 'x', condition: 'price_above', threshold: 800, active: true, ...overrides })

let root: Root
let container: HTMLDivElement
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(() => { act(() => root.unmount()); container.remove() })

function controller(rules: MonitorRule[], overrides: Partial<MonitorController> = {}) {
  return { rules, positions: [position], now: Date.now(), allowExternalData: true, hideValues: false, saveRule: vi.fn(() => true), toggleRule: vi.fn(), deleteRule: vi.fn(), ...overrides } as unknown as MonitorController
}

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

it('lists only this holding’s rules and pauses one', async () => {
  const monitor = controller([rule(), rule({ id: 'other', holdingId: 'tcs' })])
  await act(async () => root.render(<ResearchWatchRules controller={monitor} position={position} />))
  const rows = container.querySelectorAll('.rd-watch-list li')
  expect(rows).toHaveLength(1)
  expect(rows[0].textContent).toContain('Price above ₹800')
  const more = rows[0].querySelector<HTMLButtonElement>('.rd-watch-more')!
  expect(rows[0].querySelector<HTMLElement>('.rd-watch-menu-actions')!.hidden).toBe(true)
  await act(async () => more.click())
  expect(more.getAttribute('aria-expanded')).toBe('true')
  const [pause, remove] = [...rows[0].querySelectorAll<HTMLButtonElement>('.rd-watch-menu-actions button')]
  await act(async () => pause.click())
  expect(monitor.toggleRule).toHaveBeenCalledWith('r1')
  await act(async () => more.click())
  await act(async () => remove.click())
  expect(monitor.deleteRule).toHaveBeenCalledWith('r1')
})

it('adds a rule for the open holding and rejects a non-positive level', async () => {
  const monitor = controller([])
  await act(async () => root.render(<ResearchWatchRules controller={monitor} position={position} />))
  expect(container.textContent).toContain('Get an Overview alert')
  await act(async () => container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.click())
  const input = container.querySelector('input')!
  expect(document.activeElement).toBe(input)
  expect(input.placeholder).toBe('e.g. 846')
  await act(async () => type(input, '0'))
  await act(async () => container.querySelector('form')!.requestSubmit())
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Enter a price above zero, such as 846.')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(input.getAttribute('aria-describedby')).toBe(container.querySelector('[role="alert"]')!.id)
  await act(async () => type(input, '900'))
  expect(container.querySelector('[role="alert"]')).toBeNull()
  await act(async () => container.querySelector('form')!.requestSubmit())
  expect(monitor.saveRule).toHaveBeenCalledWith({ holdingId: 'hdfc', condition: 'price_above', threshold: 900 })
  expect(container.querySelector('form')).toBeNull()
  expect(document.activeElement).toBe(container.querySelector('.rd-watch-head button'))
})

it('reads a pasted rupee level but not programmer notation, and names a repeated rule', async () => {
  const monitor = controller([rule()])
  await act(async () => root.render(<ResearchWatchRules controller={monitor} position={position} />))
  await act(async () => container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.click())
  const input = container.querySelector('input')!
  const submit = async (value: string) => {
    await act(async () => type(input, value))
    await act(async () => container.querySelector('form')!.requestSubmit())
  }
  for (const value of ['1e3', '0x10', '-5', '']) {
    await submit(value)
    expect(container.querySelector('[role="alert"]')?.textContent, value).toBe('Enter a price above zero, such as 846.')
  }
  await submit('800')
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('You already have this rule.')
  expect(monitor.saveRule).not.toHaveBeenCalled()
  await submit('₹1,200')
  expect(monitor.saveRule).toHaveBeenCalledWith({ holdingId: 'hdfc', condition: 'price_above', threshold: 1200 })
})

it('returns focus on cancel and never carries a draft to another holding', async () => {
  const monitor = controller([])
  await act(async () => root.render(<ResearchWatchRules controller={monitor} position={position} />))
  await act(async () => container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.click())
  await act(async () => container.querySelector<HTMLButtonElement>('.rd-watch-form-actions button[type="button"]')!.click())
  expect(document.activeElement).toBe(container.querySelector('.rd-watch-head button'))
  await act(async () => container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.click())
  await act(async () => type(container.querySelector('input')!, '4000'))
  await act(async () => root.render(<ResearchWatchRules controller={monitor} position={{ ...position, id: 'infy', name: 'Infosys' }} />))
  expect(container.querySelector('form')).toBeNull()
  await act(async () => container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.click())
  expect(container.querySelector('input')!.value).toBe('')
})

it('masks levels and the holding type and blocks new rules while values are hidden', async () => {
  await act(async () => root.render(<ResearchWatchRules controller={controller([rule()], { hideValues: true })} position={{ ...position, type: 'mutual-fund' }} />))
  expect(container.innerHTML).not.toMatch(/800|NAV/)
  expect(container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.disabled).toBe(true)
})

it('reports unavailable rules honestly and blocks new ones for unresolved listings', async () => {
  const unresolved: Position = { ...position, identityIssue: 'Confirm this listing.' }
  await act(async () => root.render(<ResearchWatchRules controller={controller([rule()], { positions: [unresolved] })} position={unresolved} />))
  expect(container.querySelector('.rd-watch-state')?.textContent).toBe('Unavailable')
  expect(container.querySelector<HTMLButtonElement>('.rd-watch-head button')!.disabled).toBe(true)
})
