import { expect, it } from 'vitest'
import { isGlobalIndexSessionOpen } from './marketIndexSessions'

it.each([
  ['sp-500', '2026-11-14T15:00:00Z', false],
  ['sp-500', '2026-11-09T14:29:00Z', false],
  ['sp-500', '2026-11-09T14:30:00Z', true],
  ['cac-40', '2026-11-09T16:30:00Z', false],
  ['nikkei-225', '2026-11-09T06:30:00Z', false],
  ['hang-seng', '2026-11-09T05:00:00Z', true],
] as const)('gates %s at %s by its local regular session', (id, date, open) => {
  expect(isGlobalIndexSessionOpen(id, new Date(date))).toBe(open)
})
