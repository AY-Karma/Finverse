// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { MoverCards, type MoverItem } from './MoverCards'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root
let container: HTMLDivElement
const summary = { gainers: 'Biggest rise.', losers: 'Biggest fall.' }
const item = (label: string, size: number, text: string, detail?: string): MoverItem => ({ id: label, label, name: `${label} Limited`, size, text, detail })
const render = (gainers: MoverItem[], losers: MoverItem[]) => act(async () => root.render(<MoverCards gainers={gainers} losers={losers} summary={summary} />))
const card = (label: string) => container.querySelector(`section[aria-label="${label}"]`)
const texts = (scope: Element | null, selector: string) => [...scope?.querySelectorAll(selector) ?? []].map((node) => node.textContent)

beforeEach(() => { container = document.createElement('div'); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()) })

it('ranks the biggest rises and falls, largest first and at most five each', async () => {
  await render(
    [40, 100, 1, 0, 60, 20].map((size) => item(`UP${size}`, size, `+₹${size}.00`)),
    [item('DOWN', 50, '−₹50.00', '−2.00%')],
  )
  expect(texts(container, '.slide-switch button')).toEqual(['Gainers5', 'Losers1'])
  const gainers = card('Gainers')!
  expect(texts(gainers, '.mover-name')).toEqual(['UP100', 'UP60', 'UP40', 'UP20', 'UP1'])
  expect([...gainers.querySelectorAll<HTMLElement>('.mover')].map((mover) => mover.style.getPropertyValue('--size'))).toEqual(['100%', '60%', '40%', '20%', '3%'])
  expect(gainers.querySelector('.insight-reading-line')?.textContent).toBe('+₹100.00UP100')
  expect(gainers.querySelector('.insight-reading-summary')?.textContent).toBe('Biggest rise.')
  const fall = card('Losers')!.querySelector('.movers--down > .mover')!
  expect(fall.getAttribute('aria-label')).toBe('DOWN Limited: −₹50.00')
  expect(fall.getAttribute('role')).toBe('img')
  expect(fall.getAttribute('tabindex')).toBe('0')
  expect(fall.querySelector('small')?.textContent).toBe('−2.00%')
})

it('opens on the side that moved and says the other one is empty', async () => {
  const open = () => container.querySelector('.insight-slide:not([inert])')?.getAttribute('aria-label')
  await render([item('UP', 100, '+₹10.00')], [])
  expect(open()).toBe('Gainers')
  expect(card('Losers')?.textContent).toBe('No falls reported.')

  await render([], [item('DOWN', 100, '−₹10.00')])
  expect(open()).toBe('Losers')
  expect(card('Gainers')?.textContent).toBe('No rises reported.')
})

it('keeps the picked side when prices update', async () => {
  await render([item('UP', 100, '+₹10.00')], [item('DOWN', 50, '−₹5.00')])
  await act(async () => container.querySelectorAll<HTMLButtonElement>('.slide-switch button')[1].click())
  await render([item('UP', 100, '+₹12.00')], [item('DOWN', 50, '−₹6.00')])
  expect(container.querySelector('.slide-switch [aria-pressed="true"]')?.textContent).toBe('Losers1')
})

it('renders nothing when no holding moved, and no bar for an unchanged one', async () => {
  await render([], [])
  expect(container.innerHTML).toBe('')
  await render([item('FLAT', 0, '₹0.00')], [])
  expect(container.querySelector<HTMLElement>('.mover')?.style.getPropertyValue('--size')).toBe('0%')
})
