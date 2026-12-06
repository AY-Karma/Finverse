// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ImportHealthIndicator } from './ImportHealthIndicator'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined
let container: HTMLDivElement
const importedAt = Date.parse('2026-10-01T10:00:00Z')

async function render(at = importedAt) {
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root!.render(<ImportHealthIndicator importedAt={at} />))
}

beforeEach(() => vi.useFakeTimers())

it('uses the review date for status while describing a confirmation rather than a new upload', async () => {
  const reviewedAt = Date.parse('2026-11-01T10:00:00Z')
  vi.setSystemTime(reviewedAt)
  await render()
  expect(container.querySelector('.import-health')?.getAttribute('data-status')).toBe('old')
  await act(async () => root!.render(<ImportHealthIndicator importedAt={importedAt} reviewedAt={reviewedAt} />))
  expect(container.querySelector('.import-health')?.getAttribute('data-status')).toBe('healthy')
  expect(container.querySelector('.import-health')?.getAttribute('title')).toContain('Holdings confirmed unchanged within the last 7 days')
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([
  ['2026-10-08T10:00:00Z', 'healthy', 'Healthy import', 'within the last 7 days'],
  ['2026-10-10T10:00:00Z', 'aging', 'Aging import', 'up to 21 days'],
  ['2026-10-23T10:00:00Z', 'old', 'Old import', 'Import a recent holdings file'],
] as const)('provides a compact named indicator and hover explanation for %s', async (now, status, label, description) => {
  vi.setSystemTime(Date.parse(now))
  await render()
  const indicator = container.querySelector('[role="img"]')!
  expect(indicator.getAttribute('data-status')).toBe(status)
  expect(indicator.getAttribute('aria-label')).toBe(label)
  expect(indicator.getAttribute('tabindex')).toBe('0')
  expect(indicator.getAttribute('title')).toContain(description)
  const id = indicator.getAttribute('aria-describedby')
  expect(container.querySelector(`[id="${id}"]`)?.textContent).toContain(description)
})

it.each([
  ['2026-10-04T10:00:00Z', importedAt, 'Recent import'],
  ['2026-10-15T10:00:00Z', importedAt, 'Review soon'],
  ['2026-10-29T10:00:00Z', importedAt, 'Update suggested'],
  ['2026-10-29T10:00:00Z', Number.NaN, 'Date unknown'],
] as const)('provides visible freshness text at %s alongside the colored strip', async (now, at, label) => {
  vi.setSystemTime(Date.parse(now))
  await render()
  await act(async () => root!.render(<ImportHealthIndicator importedAt={at} showLabel />))
  const indicator = container.querySelector('.import-health--label')!
  expect(indicator.querySelector('.import-health-label')?.textContent).toBe(label)
  expect(indicator.getAttribute('aria-label')).toBe(label)
})
