// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpoFeed, IpoIssue } from '../ipoProtocol'
import { useIpos } from '../useIpos'
import { MonitorIpos } from './MonitorIpos'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
vi.mock('../useIpos', () => ({ useIpos: vi.fn() }))

let root: Root
let container: HTMLDivElement
const refresh = vi.fn()

function issue(id: string, overrides: Partial<IpoIssue> = {}): IpoIssue {
  return {
    id, name: `Company ${id}`, board: 'MAINBOARD', status: 'OPEN',
    openDate: '2026-11-02', closeDate: '2026-11-09', listingDate: null,
    priceMin: 90, priceMax: 100, lotSize: 100,
    sourceUrl: `https://www.nseindia.com/market-data/issue-information?symbol=${id}`,
    ...overrides,
  }
}

function setFeed(issues: IpoIssue[], overrides: Partial<IpoFeed> = {}) {
  const feed: IpoFeed = {
    issues, fetchedAt: Date.UTC(2026, 10, 7, 12), sources: [
      { name: 'NSE', url: 'https://www.nseindia.com', updatedAt: null },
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

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-07T18:29:59Z'))
  vi.mocked(useIpos).mockReset()
  refresh.mockReset()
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
  it('limits Recent to seven IST calendar dates and leaves older rows out', async () => {
    const issues = [
      issue('latest', { id: 'nse:latest', status: 'LISTED', listingDate: '2026-11-07' }),
      issue('boundary', { id: 'nse:boundary', status: 'LISTED', listingDate: '2026-11-01' }),
      issue('older', { id: 'nse:older', status: 'LISTED', listingDate: '2026-10-31' }),
    ]
    setFeed(issues, { fetchedAt: Date.parse('2026-11-07T18:29:59Z') })
    await render()
    expect(rowButtons()).toHaveLength(0)
    await click('Recent')
    expect(container.querySelector('.mi-period-scope')?.textContent).toBe('Past 7 days')
    expect(rowButtons().map((row) => row.querySelector('.mi-name')?.textContent)).toEqual(['Company latest', 'Company boundary'])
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

  it('sends people to GMP sites from the section and each unlisted issue, and shows no GMP itself', async () => {
    setFeed([issue('open'), issue('listed', { status: 'LISTED', listingDate: '2026-11-06' })])
    await render()
    const gmpLinks = () => [...container.querySelectorAll('[aria-label="Latest GMP on other sites"]')].map((nav) => [...nav.querySelectorAll('a')])
    expect(gmpLinks()).toHaveLength(1)
    expect(gmpLinks()[0].map((link) => [link.textContent, new URL(link.href).hostname, link.target, link.rel])).toEqual([
      ['InvestorGain', 'www.investorgain.com', '_blank', 'noopener noreferrer'],
      ['IPO Guru', 'www.ipoguru.in', '_blank', 'noopener noreferrer'],
      ['GMP IPO Watch', 'www.gmpipowatch.in', '_blank', 'noopener noreferrer'],
    ])
    expect(rowText(rowButtons()[0])).not.toContain('GMP')
    expect(container.querySelector('.mi-source-line')?.textContent).toContain('NSE for issues, dates and prices')
    await click('View Company open IPO details')
    expect(gmpLinks()).toHaveLength(2)
    expect(container.querySelector<HTMLAnchorElement>('.mi-issue-source')?.href).toContain('nseindia.com')
    await click('Recent')
    await click('View Company listed IPO details')
    expect(gmpLinks()).toHaveLength(1)
  })

  it('shows Upcoming issues with their dates, soonest first', async () => {
    setFeed([issue('later', { status: 'UPCOMING', openDate: '2026-11-16', closeDate: '2026-11-18' }), issue('sooner', { status: 'UPCOMING', openDate: '2026-11-10', closeDate: '2026-11-12' })])
    await render()
    await click('Upcoming')
    expect(rowButtons().map((row) => row.querySelector('.mi-name')?.textContent)).toEqual(['Company sooner', 'Company later'])
    expect(rowText(rowButtons()[0])).toContain('Opens 10 Nov')
    expect(rowText(rowButtons()[0])).toContain('₹90–₹100')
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
    expect(rowButtons()).toHaveLength(0)
    await click('IPO board')
    await act(async () => { options().find((option) => option.textContent === 'All boards')!.click() })
    expect(rowButtons()).toHaveLength(1)
    expect(rowButtons()[0].querySelector('.mi-name')?.textContent).toBe('Company future')
  })

  it('offers a retry when the first request fails', async () => {
    vi.mocked(useIpos).mockReturnValue({ feed: null, loading: false, error: 'IPOs could not be loaded.', refresh })
    await render()
    expect(container.textContent).toContain('IPOs could not be loaded.')
    expect(rowButtons()).toHaveLength(0)
    expect(container.querySelectorAll('[aria-label="Latest GMP on other sites"] a')).toHaveLength(3)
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
})
