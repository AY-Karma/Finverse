// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpoFeed, IpoIssue } from '../ipoProtocol'
import { useIpos } from '../useIpos'
import { cachedIpoGmpHistory, loadIpoGmpHistory } from '../ipoGmpHistory'
import { MonitorIpos } from './MonitorIpos'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
vi.mock('../useIpos', () => ({ useIpos: vi.fn() }))
vi.mock('../ipoGmpHistory', () => ({ cachedIpoGmpHistory: vi.fn(), loadIpoGmpHistory: vi.fn() }))

let root: Root
let container: HTMLDivElement
const refresh = vi.fn()

function issue(id: string, overrides: Partial<IpoIssue> = {}): IpoIssue {
  return {
    id, name: `Company ${id}`, board: 'MAINBOARD', status: 'OPEN',
    openDate: '2026-11-02', closeDate: '2026-11-09', listingDate: null, allotmentDate: null,
    priceMin: 90, priceMax: 100, lotSize: 100,
    sourceUrl: `https://www.xflot.com/ipo/${id}`,
    gmp: null,
    ...overrides,
  }
}

function setFeed(issues: IpoIssue[], overrides: Partial<IpoFeed> = {}) {
  const feed: IpoFeed = {
    issues, fetchedAt: Date.UTC(2026, 10, 7, 12), sources: [
      { name: 'Xflot', url: 'https://www.xflot.com', updatedAt: null },
    ], warnings: [], stale: false, ...overrides,
  }
  vi.mocked(useIpos).mockReturnValue({ feed, loading: false, error: null, refresh })
  vi.mocked(Date.now).mockReturnValue(feed.fetchedAt)
}

async function render(allowed = true, props: Omit<Parameters<typeof MonitorIpos>[0], 'allowed'> = {}) {
  await act(async () => { root.render(<MonitorIpos allowed={allowed} {...props} />) })
}

async function click(label: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => {
      const name = candidate.getAttribute('aria-label')
      if (name === label || name?.startsWith(`${label}: `)) return true
      const copy = candidate.cloneNode(true) as HTMLElement
      copy.querySelectorAll('[aria-hidden="true"]').forEach((element) => element.remove())
      return copy.textContent?.trim() === label
    })
  expect(button, `Expected button ${label}`).toBeDefined()
  await act(async () => { button!.click() })
}

function rowButtons() {
  return [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
    .filter((button) => button.getAttribute('aria-label')?.startsWith('View '))
}

function rowText(button: HTMLButtonElement) { return button.closest('.mi-row')!.textContent }
function upcomingRows() { return [...container.querySelectorAll<HTMLElement>('.mi-upcoming-row')] }

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-07T18:29:59Z'))
  vi.mocked(useIpos).mockReset()
  refresh.mockReset()
  vi.mocked(cachedIpoGmpHistory).mockReset().mockReturnValue(null)
  vi.mocked(loadIpoGmpHistory).mockReset().mockImplementation(async (slug) => ({ slug, gmp: null, checkedAt: Date.now() }))
  vi.mocked(useIpos).mockReturnValue({ feed: null, loading: false, error: null, refresh })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.restoreAllMocks()
})

describe('Monitor IPOs', () => {
  it('limits Recent to seven IST calendar dates and excludes older rows from history preparation', async () => {
    const issues = [
      issue('latest', { id: 'xflot:latest', status: 'LISTED', listingDate: '2026-11-07' }),
      issue('boundary', { id: 'xflot:boundary', status: 'LISTED', listingDate: '2026-11-01' }),
      issue('older', { id: 'xflot:older', status: 'LISTED', listingDate: '2026-10-31' }),
    ]
    setFeed(issues, { fetchedAt: Date.parse('2026-11-07T18:29:59Z') })
    await render()
    expect(rowButtons()).toHaveLength(0)
    await click('Recent')
    expect(container.querySelector('.mi-period-scope')?.textContent).toBe('Past 7 days')
    expect(rowButtons().map((row) => row.querySelector('.mi-name')?.textContent)).toEqual(['Company latest', 'Company boundary'])
    expect(loadIpoGmpHistory).not.toHaveBeenCalledWith('older')
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-11-07T18:30:00Z'))
    await render()
    expect(rowButtons().map((row) => row.querySelector('.mi-name')?.textContent)).toEqual(['Company latest'])
  })

  it('lets Open issues be watched and unwatched and disables editing when read-only', async () => {
    const selected = issue('watchable')
    const onWatch = vi.fn(), onUnwatch = vi.fn()
    setFeed([selected])
    await render(true, { onWatch, onUnwatch })
    await click('View Company watchable IPO details')
    expect(container.querySelector('.mi-watch-action button')?.getAttribute('title')).toBe('Overview reminds you on 9 Nov')
    await click('Watch last day')
    expect(onWatch).toHaveBeenCalledExactlyOnceWith(selected)
    await render(true, { onWatch, onUnwatch, watchedIds: [selected.id] })
    expect(container.querySelector('.mi-watch-action button')?.getAttribute('aria-pressed')).toBe('true')
    await click('Watching last day')
    expect(onUnwatch).toHaveBeenCalledExactlyOnceWith(selected.id)
    await render(true, { onWatch, onUnwatch, watchReadOnly: true })
    const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find((element) => element.textContent === 'Watch last day')!
    expect(button.disabled).toBe(true)
    await act(async () => button.click())
    expect(onWatch).toHaveBeenCalledTimes(1)
  })

  it('requires an announced closing date and does not offer last-day watches for past IPOs', async () => {
    const onWatch = vi.fn()
    setFeed([issue('unknown-close', { closeDate: null }), issue('past', { status: 'LISTED', listingDate: '2026-11-06' })])
    await render(true, { onWatch })
    await click('View Company unknown-close IPO details')
    expect(container.textContent).toContain('Closing date not announced')
    const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find((element) => element.textContent === 'Watch last day')!
    expect(button.disabled).toBe(true)
    await act(async () => button.click())
    expect(onWatch).not.toHaveBeenCalled()
    await click('Recent')
    await click('View Company past IPO details')
    expect(container.querySelector('.mi-watch-action')).toBeNull()
  })

  it('sorts signed GMP amounts with real zero preserved and missing quotes last', async () => {
    const premium = (amount: number) => ({ amount, percent: amount, source: 'Xflot' as const, sourceUrl: 'https://www.xflot.com/ipo/example', sourceUpdatedAt: null, observedAt: null, sources: null, rangeLow: null, rangeHigh: null })
    setFeed([issue('missing'), issue('zero', { gmp: premium(0) }), issue('negative', { gmp: premium(-5) }), issue('positive', { gmp: premium(80) })])
    await render()
    const names = () => rowButtons().map((row) => row.querySelector('.mi-name')!.textContent)
    await click('Sort IPOs'); await click('GMP: highest')
    expect(names()).toEqual(['Company positive', 'Company zero', 'Company negative', 'Company missing'])
    await click('Sort IPOs'); await click('GMP: lowest')
    expect(names()).toEqual(['Company negative', 'Company zero', 'Company positive', 'Company missing'])
    expect(rowText(rowButtons()[1])).toContain('₹0')
  })

  it('includes historical GMP beyond the initial four rows when ranking the full recent list', async () => {
    vi.mocked(loadIpoGmpHistory).mockImplementation(async (slug) => ({ slug, checkedAt: Date.now(), gmp: {
      amount: slug === 'listed-4' ? 80 : 1, percent: slug === 'listed-4' ? 80 : 1,
      source: 'Xflot', sourceUrl: `https://www.xflot.com/ipo/${slug}`, asOfDate: '2026-11-01',
      sourceUpdatedAt: null, observedAt: null, sources: null, rangeLow: null, rangeHigh: null,
    } }))
    setFeed(Array.from({ length: 5 }, (_, index) => issue(`listed-${index}`, {
      id: `xflot:listed-${index}`, status: 'LISTED', openDate: '2026-10-15', listingDate: `2026-11-0${6 - index}`,
    })))
    await render()
    await click('Recent')
    expect(loadIpoGmpHistory).not.toHaveBeenCalledWith('listed-4')
    await click('Sort IPOs'); await click('GMP: highest')
    expect(loadIpoGmpHistory).toHaveBeenCalledWith('listed-4')
    expect(rowButtons()).toHaveLength(4)
    expect(rowButtons()[0].querySelector('.mi-name')?.textContent).toBe('Company listed-4')
    expect(rowText(rowButtons()[0])).toContain('As of 1 Nov')
    await click('View Company listed-4 IPO details')
    expect(container.querySelector('[aria-label="Company listed-4 IPO details"]')?.textContent).toContain('Historical GMP')
  })

  it('respects external-data settings and hides previously loaded rows when disabled', async () => {
    setFeed([issue('saved')])
    await render()
    expect(rowButtons()).toHaveLength(1)
    await render(false)
    expect(vi.mocked(useIpos).mock.calls.slice(-1)[0]?.[0]).toBe(false)
    expect(rowButtons()).toHaveLength(0)
    expect(container.querySelector('a[href="/app/settings"]')).toBeNull()
    expect(container.textContent).toContain('Market data is paused')
    expect(container.textContent).toContain('Reload workspace')
  })

  it('keeps lifecycle and board filters independent and limits the default list', async () => {
    setFeed([
      ...Array.from({ length: 6 }, (_, index) => issue(`open-${index}`)),
      issue('sme-open', { board: 'SME' }),
      issue('future', { status: 'UPCOMING', openDate: '2026-11-16', closeDate: '2026-11-18' }),
      issue('listed', { status: 'LISTED', listingDate: '2026-11-06' }),
    ])
    await render()
    expect(rowButtons()).toHaveLength(4)
    await click('View all 7 IPOs')
    expect(rowButtons()).toHaveLength(7)
    await click('Show less')
    expect(rowButtons()).toHaveLength(4)

    await click('IPO board')
    const options = () => [...container.querySelectorAll<HTMLButtonElement>('[role="option"]')]
    await act(async () => { options().find((option) => option.textContent === 'SME')!.click() })
    expect(container.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(container.querySelector('.mi-board-trigger'))
    expect(rowButtons()).toHaveLength(1)
    expect(rowButtons()[0].getAttribute('aria-label')).toContain('Company sme-open')
    await click('Upcoming')
    expect(upcomingRows()).toHaveLength(0)
    await click('IPO board')
    await act(async () => { options().find((option) => option.textContent === 'All boards')!.click() })
    expect(upcomingRows()).toHaveLength(1)
    expect(upcomingRows()[0].querySelector('.mi-name')?.textContent).toBe('Company future')
  })

  it('offers a retry when the first request fails', async () => {
    vi.mocked(useIpos).mockReturnValue({ feed: null, loading: false, error: 'IPOs could not be loaded.', refresh })
    await render()
    expect(container.textContent).toContain('IPOs could not be loaded.')
    expect(rowButtons()).toHaveLength(0)
    await click('Try again')
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('keeps saved rows readable when the latest refresh fails', async () => {
    setFeed([issue('cached')], { stale: true, warnings: ['The upstream source is unavailable.'] })
    await render()
    expect(rowButtons()).toHaveLength(1)
    const notice = container.querySelector('[role="status"]')!
    expect(notice.textContent).toBe('Showing saved IPOs. The latest refresh failed.')
    expect(notice.closest('details')).toBeNull()
    expect(container.querySelector('.mi-loading')).toBeNull()
    await click('Refresh IPOs')
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('offers a scoped retry for failed historical retrieval', async () => {
    vi.mocked(loadIpoGmpHistory).mockRejectedValueOnce(new Error('Offline'))
    setFeed([issue('listed', { id: 'xflot:listed', status: 'LISTED', listingDate: '2026-11-06' })])
    await render()
    await click('Recent')
    expect(rowText(rowButtons()[0])).toContain('History unavailable')
    await click('View Company listed IPO details')
    expect(container.textContent).toContain('Historical GMP could not be loaded')
    await click('Try again')
    expect(loadIpoGmpHistory).toHaveBeenLastCalledWith('listed', true)
  })

  it.each([
    { reason: 'another offer window', asOfDate: '2025-10-22', percent: 80 },
    { reason: 'another issue price', asOfDate: '2026-10-22', percent: 20 },
  ])('does not attach cached history from $reason', async ({ asOfDate, percent }) => {
    vi.mocked(cachedIpoGmpHistory).mockReturnValue({ slug: 'listed', checkedAt: Date.now(), gmp: {
      source: 'Xflot', sourceUrl: 'https://www.xflot.com/ipo/listed', amount: 80, percent,
      asOfDate, observedAt: null, sourceUpdatedAt: null, sources: 2, rangeLow: 75, rangeHigh: 85,
    } })
    setFeed([issue('listed', { id: 'xflot:listed', status: 'LISTED', openDate: '2026-10-15', closeDate: '2026-10-19', listingDate: '2026-10-23' })], { fetchedAt: Date.UTC(2026, 9, 25, 12) })
    await render()
    await click('Recent')
    expect(rowText(rowButtons()[0])).toContain('History unavailable')
    expect(rowText(rowButtons()[0])).not.toContain('As of 22 Oct')
  })

  it('credits IPO Guru in plain sight, shows when a GMP was quoted, and offers no history it does not have', async () => {
    setFeed([
      issue('open', { id: 'nse:OPEN', gmp: { amount: 7.5, percent: 7.5, source: 'IPO Guru', sourceUrl: 'https://www.ipoguru.in/ipo/open', sourceUpdatedAt: Date.UTC(2026, 10, 7, 7, 6), observedAt: null, sources: null, rangeLow: null, rangeHigh: null } }),
      issue('listed', { id: 'nse:LISTED', status: 'LISTED', listingDate: '2026-11-06' }),
    ], { sources: [{ name: 'NSE', url: 'https://www.nseindia.com/', updatedAt: null }, { name: 'IPO Guru', url: 'https://www.ipoguru.in/', updatedAt: null }] })
    await render()
    const credit = container.querySelector('.mi-credit')
    expect(credit?.closest('details')).toBeNull()
    expect(credit?.querySelector('a')?.href).toBe('https://www.ipoguru.in/')
    await click('View Company open IPO details')
    expect(container.querySelector('.mi-facts')?.textContent).toMatch(/GMP updated.*12:36/)
    await click('Recent')
    expect(rowText(rowButtons()[0])).toContain('Not reported')
    expect(rowText(rowButtons()[0])).not.toContain('history')
  })
})
