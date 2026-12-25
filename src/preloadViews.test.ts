// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dateFormatter } from './formatters'
import { preloadViewsWhenIdle } from './preloadViews'

const loadView = vi.hoisted(() => vi.fn())
vi.mock('./viewModules', () => ({ loadView }))
beforeEach(() => { vi.useFakeTimers(); loadView.mockReset().mockResolvedValue(undefined) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); Reflect.deleteProperty(navigator, 'connection'); Reflect.deleteProperty(navigator, 'serviceWorker') })

it('loads screens in turn and carries on past a failed one', async () => {
  let finish = () => {}
  loadView.mockReturnValueOnce(new Promise<void>((_, reject) => { finish = () => reject(new Error('offline')) }))
  const ready = vi.fn()
  preloadViewsWhenIdle(['insights', 'holdings'], ready)
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView.mock.calls).toEqual([['insights']])
  expect(ready).not.toHaveBeenCalled()
  finish()
  // Never while the page is in use.
  for (let i = 0; i < 10; i++) {
    await vi.advanceTimersByTimeAsync(500)
    window.dispatchEvent(new Event('scroll'))
  }
  expect(ready).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView.mock.calls).toEqual([['insights'], ['holdings']])
  expect(ready).toHaveBeenCalledOnce()
})

it('stops while waiting for a quiet moment', async () => {
  const ready = vi.fn()
  const stop = preloadViewsWhenIdle(['insights'], ready)
  await vi.advanceTimersByTimeAsync(2_000)
  stop()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView).toHaveBeenCalledOnce()
  expect(ready).not.toHaveBeenCalled()
})

it('stops when cancelled and stays off with data saver on', async () => {
  preloadViewsWhenIdle(['insights'])()
  Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })
  preloadViewsWhenIdle(['insights'])
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView).not.toHaveBeenCalled()
})

it('builds formatters no screen has used yet while idle, and stops when cancelled', async () => {
  const format = dateFormatter({ day: 'numeric', year: '2-digit' })
  const build = vi.spyOn(Intl, 'DateTimeFormat')
  preloadViewsWhenIdle([])()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(build).not.toHaveBeenCalled()
  preloadViewsWhenIdle([])
  await vi.advanceTimersByTimeAsync(1_000)
  expect(build).toHaveBeenCalledWith('en-IN', { day: 'numeric', year: '2-digit' })
  build.mockClear()
  format.format(0)
  expect(build).not.toHaveBeenCalled()
})

it('waits for the first screen, but not when the screens are already on the device', async () => {
  const stop = preloadViewsWhenIdle(['insights'])
  await vi.advanceTimersByTimeAsync(1_000)
  expect(loadView).not.toHaveBeenCalled()
  stop()
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: {} } })
  vi.stubGlobal('requestIdleCallback', (run: () => void) => window.setTimeout(run, 1))
  preloadViewsWhenIdle(['holdings'])
  await vi.advanceTimersByTimeAsync(1_000)
  expect(loadView.mock.calls).toEqual([['holdings']])
})
