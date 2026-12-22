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
const card = (label: string) => container.querySelector(`article[aria-label="${label}"]`)
const texts = (scope: Element | null, selector: string) => [...scope?.querySelectorAll(selector) ?? []].map((node) => node.textContent)

beforeEach(() => { container = document.createElement('div'); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()) })

it('pairs the biggest rises and falls, largest first and at most five each', async () => {
  await render(
    [40, 100, 1, 0, 60, 20].map((size) => item(`UP${size}`, size, `+₹${size}.00`)),
    [item('DOWN', 50, '−₹50.00', '−2.00%')],
  )
  expect(container.querySelector('.insight-cards--paired')?.children).toHaveLength(2)
  const gainers = card('Gainers')!
  expect(texts(gainers, '.mover-name')).toEqual(['UP100', 'UP60', 'UP40', 'UP20', 'UP1'])
  expect([...gainers.querySelectorAll<HTMLElement>('.mover')].map((mover) => mover.style.getPropertyValue('--size'))).toEqual(['100%', '60%', '40%', '20%', '3%'])
  expect(gainers.querySelector('.insight-card-chip')?.textContent).toBe('5')
  expect(gainers.querySelector('.insight-card-reading')?.textContent).toBe('+₹100.00UP100')
  expect(gainers.querySelector('.insight-card-summary')?.textContent).toBe('Biggest rise.')
  const fall = card('Losers')!.querySelector('.movers--down > .mover')!
  expect(fall.getAttribute('aria-label')).toBe('DOWN Limited: −₹50.00')
  expect(fall.getAttribute('role')).toBe('img')
  expect(fall.getAttribute('tabindex')).toBe('0')
  expect(fall.querySelector('small')?.textContent).toBe('−2.00%')
})

it('gives a one-sided day the whole width and says the other side is empty', async () => {
  await render([item('UP', 100, '+₹10.00')], [])
  expect(card('Losers')).toBeNull()
  expect(container.querySelector('.insight-cards--paired')).toBeNull()
  expect(card('Gainers')?.querySelector('.insight-card-summary')?.textContent).toBe('Biggest rise. No falls reported.')

  await render([], [item('DOWN', 100, '−₹10.00')])
  expect(card('Gainers')).toBeNull()
  expect(card('Losers')?.querySelector('.insight-card-summary')?.textContent).toBe('Biggest fall. No rises reported.')
})

it('renders nothing when no holding moved, and no bar for an unchanged one', async () => {
  await render([], [])
  expect(container.innerHTML).toBe('')
  await render([item('FLAT', 0, '₹0.00')], [])
  expect(container.querySelector<HTMLElement>('.mover')?.style.getPropertyValue('--size')).toBe('0%')
})
