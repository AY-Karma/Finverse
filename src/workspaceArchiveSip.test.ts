import './test/storage'
import { afterEach, describe, expect, it } from 'vitest'
import { type MonitorState } from './monitor'
import type { Settings } from './types'
import { captureWorkspaceRecords, createWorkspaceArchive, parseWorkspaceArchive, restoreWorkspaceArchive } from './workspaceArchive'

const settings: Settings = {
  currency: 'INR', allowExternalData: true, density: 'compact', accent: 'cobalt', mode: 'light', hideValues: false,
  focusRings: true, sidebarValue: false, sidebarYearRange: true, marketIndices: ['nifty-50', 'nifty-bank'],
}

const sipPlan = {
  id: 'sip-1', schemeCode: 122639, schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth', amount: 5000,
  day: 5, start: '2026-12-05', provider: 'groww', method: 'Provider AutoPay', paused: false,
  instalments: [
    {
      date: '2026-11-05', status: 'recorded' as const, amount: 5000, navDate: '2026-11-05', nav: 100, units: 50,
      added: true as const,
      review: [{ accountId: 'account-1', importId: 'statement-2', statementDate: '2026-11-10' }],
    },
    {
      date: '2026-10-05', status: 'recorded' as const, amount: 5000, navDate: '2026-10-05', nav: 100, units: 50,
      imported: { statementDate: '2026-10-31' },
    },
  ],
}

afterEach(() => localStorage.clear())

describe('SIP workspace archive', () => {
  it('restores Not yet answers and older accountless claims from a backup', async () => {
    const monitor: MonitorState = { rules: [], events: [], alerts: [], sipPlans: [sipPlan] }
    const saved = createWorkspaceArchive([], settings, [], monitor)
    const preview = parseWorkspaceArchive(JSON.stringify(saved))

    expect(preview.archive.monitor.sipPlans).toEqual([sipPlan])
    await restoreWorkspaceArchive(preview.archive, captureWorkspaceRecords())

    const restored = JSON.parse(localStorage.getItem('finverse:monitor:v1')!)
    expect(restored.sipPlans).toEqual([sipPlan])
  })
})
