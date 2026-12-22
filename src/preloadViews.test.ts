// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { preloadViewsWhenIdle } from './preloadViews'

const loadView = vi.hoisted(() => vi.fn())
vi.mock('./viewModules', () => ({ loadView }))
beforeEach(() => { vi.useFakeTimers(); loadView.mockReset().mockResolvedValue(undefined) })
afterEach(() => { vi.useRealTimers(); Reflect.deleteProperty(navigator, 'connection') })

it('loads screens in turn and carries on past a failed one', async () => {
  let finish = () => {}
  loadView.mockReturnValueOnce(new Promise<void>((_, reject) => { finish = () => reject(new Error('offline')) }))
  preloadViewsWhenIdle(['insights', 'holdings'])
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView.mock.calls).toEqual([['insights']])
  finish()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView.mock.calls).toEqual([['insights'], ['holdings']])
})

it('stops when cancelled and stays off with data saver on', async () => {
  preloadViewsWhenIdle(['insights'])()
  Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })
  preloadViewsWhenIdle(['insights'])
  await vi.advanceTimersByTimeAsync(5_000)
  expect(loadView).not.toHaveBeenCalled()
})
