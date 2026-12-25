// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MarketStatus } from './MarketStatus'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  localStorage.setItem('finverse:hour-cycle:v1', '12')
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
    ['during a session', '2026-12-24T06:00:00Z', ['Market open', 'Closes 3:30 pm']],
    ['in the Muhurat session', '2026-11-08T09:00:00Z', ['Market open', 'Closes 3:30 pm']],
    ['before the open', '2026-12-24T03:00:00Z', ['Market closed', 'Opens today 9:15 am']],
    ['after the close', '2026-12-23T11:00:00Z', ['Market closed', 'Opens tomorrow 9:15 am']],
    ['on a holiday before a weekend', '2026-12-25T06:00:00Z', ['Closed for Christmas', 'Opens Mon 9:15 am']],
    ['once the IST holiday starts', '2026-10-19T18:30:00Z', ['Closed for Dussehra', 'Opens tomorrow 9:15 am']],
    ['without a bundled calendar', '2028-01-04T14:00:00Z', ['Market closed']],
  ])('says what happens next %s', async (_, date, expected) => {
    await render(date)
    expect(line()).toEqual(expected)
    expect(container.querySelector('details')!.open).toBe(false)
  })

  it('keeps the full dates and the holiday in the panel', async () => {
    await render('2026-10-19T04:00:00Z')
    expect(panel()).toContain('Closes todayMon 19 Oct, 3:30 pm IST')
    expect(panel()).toContain('Last closeFri 16 Oct, 3:30 pm IST')
    expect(panel()).toContain('Next openWed 21 Oct, 9:15 am IST')
    expect(panel()).toContain('Next holidayDussehraTue 20 Oct · in 1 day')
    await render('2026-12-25T06:00:00Z')
    expect(panel()).toContain('Holiday todayChristmasFri 25 Dec')
    // The next holiday appears a week ahead, not before.
    await render('2027-01-18T06:00:00Z')
    expect(panel()).not.toContain('holiday')
    await render('2027-01-19T06:00:00Z')
    expect(panel()).toContain('Next holidayRepublic DayTue 26 Jan · in 7 days')
    await render('2027-11-01T06:00:00Z')
    expect(panel()).not.toContain('holiday')
    await render('2028-01-04T06:00:00Z')
    expect(panel()).toBe('2028 holiday calendar unavailable. Check NSE for dates.')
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
