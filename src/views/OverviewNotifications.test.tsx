// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { useMonitor } from '../useMonitor'
import { OverviewNotifications } from './OverviewNotifications'

vi.mock('../useMonitor', () => ({ useMonitor: vi.fn() }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('Overview notifications', () => {
  it('reminds about an active SIP instalment on its date in India and opens its settings', async () => {
    const navigate = vi.fn()
    const plan = { id: 'sip-1', schemeCode: 1, schemeName: 'Example Flexi Cap Fund Direct Growth', amount: 5000, day: 5, start: '2026-12-05', provider: 'groww', method: 'Provider AutoPay', paused: false }
    vi.mocked(useMonitor).mockReturnValue({ now: Date.UTC(2026, 11, 4, 19), hideValues: false, events: [], alerts: [], statusMessage: '',
      sipPlans: [plan, { ...plan, id: 'sip-2', schemeName: 'Paused fund', paused: true }, { ...plan, id: 'sip-3', schemeName: 'Skipped fund', skipDate: '2026-12-05' }],
    } as unknown as ReturnType<typeof useMonitor>)
    const container = document.createElement('div'), root = createRoot(container)
    try {
      await act(async () => root.render(<OverviewNotifications onGoTo={navigate} />))
      expect([...container.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['Example Flexi Cap Fund Direct GrowthSIP instalment today · ₹5,000'])
      await act(async () => container.querySelector<HTMLButtonElement>('.overview-notice-link')!.click())
      expect(navigate).toHaveBeenCalledWith('settings', 'manage-holdings')
    } finally { await act(async () => root.unmount()) }
  })

  it('hides personal signals and provides a neutral empty state', async () => {
    const controller = { now: Date.now(), hideValues: true, sipPlans: [], events: [], alerts: [], statusMessage: '' }
    vi.mocked(useMonitor).mockReturnValue(controller as unknown as ReturnType<typeof useMonitor>)
    const container = document.createElement('div'), root = createRoot(container)
    try {
      await act(async () => root.render(<OverviewNotifications onGoTo={vi.fn()} pendingListings={3} foliosNeedReview />))
      expect(container.textContent).not.toContain('3')
      expect(container.querySelector('[data-action-due="true"]')).toBeNull()
      controller.hideValues = false
      await act(async () => root.render(<OverviewNotifications onGoTo={vi.fn()} />))
      expect(container.textContent).toContain('No actions due today.')
    } finally { await act(async () => root.unmount()) }
  })

  it('notifies followed calendar days on the day and opens reminders in Monitor', async () => {
    const navigate = vi.fn(), dismiss = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ events: [], fetchedAt: '2026-11-28T00:00:00Z' })))
    vi.mocked(useMonitor).mockReturnValue({ now: Date.parse('2026-11-28T06:00:00Z'), hideValues: false, allowExternalData: true, sipPlans: [], events: [{ id: 'note', title: 'Review levels', date: '2026-11-28', reminder: true }], alerts: [], statusMessage: '',
      follows: { days: ['2026-11-28'], dismissed: [] }, dismissFollowNotice: dismiss,
    } as unknown as ReturnType<typeof useMonitor>)
    const container = document.createElement('div'), root = createRoot(container)
    try {
      await act(async () => root.render(<OverviewNotifications onGoTo={navigate} />))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
      const items = [...container.querySelectorAll('li')].map((item) => item.textContent)
      expect(items).toEqual(['India IIP (industrial production)Today · Economic calendarDone', 'Review levelsReminder due todayDone'])
      await act(async () => container.querySelectorAll<HTMLButtonElement>('.overview-notice-done')[0].click())
      expect(dismiss).toHaveBeenCalledWith(expect.stringMatching(/^economy:/))
      await act(async () => container.querySelector<HTMLButtonElement>('.overview-notice-link')!.click())
      expect(navigate).toHaveBeenCalledWith('holdings', 'monitor-economy')
      await act(async () => container.querySelectorAll<HTMLButtonElement>('.overview-notice-link')[1].click())
      expect(navigate).toHaveBeenLastCalledWith('holdings', 'monitor-reminders')
    } finally { await act(async () => root.unmount()); vi.unstubAllGlobals() }
  })
})
