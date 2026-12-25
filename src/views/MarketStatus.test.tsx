// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MarketStatus } from './MarketStatus'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

const render = (date: string, props = {}) => act(async () => root.render(<MarketStatus externalEnabled now={new Date(date)} {...props} />))
const line = () => [...container.querySelectorAll('.market-status-line > span')].map((part) => part.textContent)
const panel = () => container.querySelector('.market-status-panel')!.textContent

describe('market status', () => {
  it.each([
    ['during a session', '2026-12-24T06:00:00Z', ['Market open', 'Closes 15:30']],
    ['in the Muhurat session', '2026-11-08T09:00:00Z', ['Market open', 'Closes 15:30']],
    ['before the open', '2026-12-24T03:00:00Z', ['Market closed', 'Opens today 09:15']],
    ['after the close', '2026-12-23T11:00:00Z', ['Market closed', 'Opens tomorrow 09:15']],
    ['on a holiday before a weekend', '2026-12-25T06:00:00Z', ['Closed for Christmas', 'Opens Mon 09:15']],
    ['once the IST holiday starts', '2026-10-19T18:30:00Z', ['Closed for Dussehra', 'Opens tomorrow 09:15']],
    ['without a bundled calendar', '2027-01-04T14:00:00Z', ['Market closed']],
  ])('says what happens next %s', async (_, date, expected) => {
    await render(date)
    expect(line()).toEqual(expected)
    expect(container.querySelector('details')!.open).toBe(false)
  })

  it('keeps the full dates and the holiday in the panel', async () => {
    await render('2026-10-19T04:00:00Z')
    expect(panel()).toContain('Last closeFri 16 Oct, 15:30 IST')
    expect(panel()).toContain('Next openWed 21 Oct, 09:15 IST')
    expect(panel()).toContain('Next holidayDussehraTue 20 Oct · in 1 day')
    await render('2026-12-25T06:00:00Z')
    expect(panel()).toContain('Holiday todayChristmasFri 25 Dec')
    await render('2026-12-28T06:00:00Z')
    expect(panel()).toContain('Next holidayNo more in 2026')
    await render('2027-01-04T06:00:00Z')
    expect(panel()).toBe('2027 holiday calendar unavailable. Check NSE for dates.')
  })

  it('closes on a tap outside or Escape', async () => {
    await render('2026-12-24T06:00:00Z')
    const details = container.querySelector('details')!
    details.open = true
    container.querySelector('dl')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(details.open).toBe(true)
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(details.open).toBe(false)
    details.open = true
    await act(async () => { details.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(details.open).toBe(false)
  })

  it('shows paused prices and refresh problems', async () => {
    await render('2026-12-24T06:00:00Z', { externalEnabled: false, issue: 'Quotes could not be reached', issueRole: 'alert' })
    expect(line()[0]).toBe('Prices paused')
    expect(panel()).toContain('Showing imported prices.')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Quotes could not be reached')
  })
})
