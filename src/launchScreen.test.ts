// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import { LAUNCH_SCREEN_KEY, replayLaunchTap, saveLaunchScreen } from './launchScreen'

const scripts = [...readFileSync('index.html', 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
const FOLIOS = '[{"id":"a"}]'
const OVERVIEW = `<div class="app-shell"><button class="nav-item" aria-label="Monitor"></button><main><div role="status">Live</div>
  <div class="overview-body"><div>TCS ₹1,000</div><div>charts</div></div><div hidden>Other screen</div></main><dialog open>Import</dialog></div>`

/** Opens the page as the browser does: the boot screen, then the two launch scripts. */
function launch(path = '/app', styles = '') {
  window.history.replaceState({}, '', path)
  document.body.innerHTML = '<div id="root"><div class="boot"></div></div><template id="welcome"><div class="app-shell" data-launch="">Welcome</div></template>' + styles
  for (const script of scripts.slice(1)) new Function(script)()
  return document.getElementById('root')!
}
function leave() {
  document.body.innerHTML = `<div id="root">${OVERVIEW}</div>`
  saveLaunchScreen()
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app')
  localStorage.setItem('finverse:folios', FOLIOS)
  localStorage.setItem('finverse:settings', '{"hideValues":false}')
})

it('opens on Overview as it was left, without other screens, dialogs or announcements', () => {
  leave()
  const root = launch()
  expect(root.textContent).toContain('TCS ₹1,000')
  expect(root.querySelector('.boot, dialog, [hidden], [role="status"]')).toBeNull()
  expect(root.textContent).not.toContain('charts')
  expect(root.firstElementChild!.getAttribute('aria-hidden')).toBe('true')
})

it.each([
  ['values were hidden since', () => localStorage.setItem('finverse:settings', '{"hideValues":true}')],
  ['a holding changed to one of the same length', () => localStorage.setItem('finverse:folios', '[{"id":"b"}]')],
  ['the holdings changed', () => localStorage.setItem('finverse:folios', '[{"id":"a"},{"id":"b"}]')],
  ['a recovery is pending', () => localStorage.setItem('finverse:workspace-write:v1', '{}')],
  ['it is over a week old', () => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 86_400_000)],
])('keeps the saved screen back when %s', (_label, change) => {
  leave()
  change()
  expect(launch().querySelector('.boot')).not.toBeNull()
  vi.restoreAllMocks()
})

it('never shows holdings after the portfolio is removed, and deletes the copy', () => {
  leave()
  localStorage.setItem('finverse:folios', '[]')
  expect(launch().textContent).toBe('Welcome')
  document.body.innerHTML = '<div id="root"><div class="app-shell">Welcome</div></div>'
  saveLaunchScreen()
  expect(localStorage.getItem(LAUNCH_SCREEN_KEY)).toBeNull()
})

it('deletes the copy when the app is left on another screen after the holdings changed', () => {
  leave()
  window.history.replaceState({}, '', '/app/settings')
  saveLaunchScreen()
  expect(localStorage.getItem(LAUNCH_SCREEN_KEY)).not.toBeNull()
  localStorage.setItem('finverse:folios', '[]')
  saveLaunchScreen()
  expect(localStorage.getItem(LAUNCH_SCREEN_KEY)).toBeNull()
})

it('keeps the first ledger page and closed menus, however the app was left', () => {
  leave()
  document.body.innerHTML = '<div id="root"><div class="app-shell"><div class="overview-body"><details open>Sort</details><button class="ledger-page-button" aria-label="Previous page">2</button></div></div></div>'
  saveLaunchScreen()
  expect(launch().textContent).toContain('TCS')
  document.body.innerHTML = '<div id="root"><div class="app-shell"><div class="overview-body" data-changed=""><section>Mutual funds only</section></div></div></div>'
  saveLaunchScreen()
  expect(launch().textContent).toContain('TCS')
  document.body.innerHTML = '<div id="root"><div class="app-shell"><div class="overview-body"><section><details open>Sort</details><button class="ledger-page-button" aria-label="Previous page" disabled>1</button></section></div></div></div>'
  saveLaunchScreen()
  expect(launch().querySelector('details')?.hasAttribute('open')).toBe(false)
})

it('holds the placeholders the charts open with where they come first', () => {
  document.body.innerHTML = '<div id="root"><div class="app-shell"><div class="sidebar-ranges">1-year highs</div><span class="market-refresh-issue">Quotes could not be reached</span><main class="main"><button>Back to Research</button></main><div class="overview-body"><div class="overview-pair"><div class="panel--portfolio"><div class="chart">₹2,70,000</div></div><section><div class="market-mood-layout">Fear</div></section></div></div></div></div>'
  saveLaunchScreen()
  const panel = launch().querySelector('.panel--portfolio')!
  expect(panel.textContent).toBe('Preparing portfolio performance…')
  expect(document.querySelector('.market-mood-layout, .sidebar-ranges, .main > button')).toBeNull()
  expect(document.querySelector('.market-refresh-issue')!.textContent).toBe('')
  expect(document.querySelectorAll('.market-mood-pending .skeleton-rows > div')).toHaveLength(5)
  expect(readFileSync('src/views/Overview.tsx', 'utf8')).toContain('<div className="portfolio-performance-placeholder" role="status">Preparing portfolio performance…</div>')
})

it('waits for all of Overview\'s own stylesheets, so it never shows without them', () => {
  leave()
  const root = launch('/app', '<template id="overview-styles"><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"></template>')
  const [first, second] = document.querySelectorAll('body > link')
  first.dispatchEvent(new Event('load'))
  expect(root.querySelector('.boot')).not.toBeNull()
  second.dispatchEvent(new Event('load'))
  expect(root.textContent).toContain('TCS')
})

it('never replaces the live screen when the stylesheets arrive late', () => {
  leave()
  const root = launch('/app', '<template id="overview-styles"><link rel="stylesheet" href="/a.css"></template>')
  root.innerHTML = 'Live app'
  document.querySelector('body > link')!.dispatchEvent(new Event('load'))
  expect(root.textContent).toBe('Live app')
})

it('shows it on Overview only', () => {
  leave()
  expect(launch('/app/monitor').querySelector('.boot')).not.toBeNull()
  expect(launch('/app?sample').querySelector('.boot')).not.toBeNull()
})

it('opens the tab tapped before the app was ready', () => {
  leave()
  launch().querySelector<HTMLElement>('.nav-item')!.click()
  document.body.innerHTML = `<div id="root">${OVERVIEW}</div>`
  const opened = vi.fn()
  document.querySelector('.nav-item')!.addEventListener('click', opened)
  replayLaunchTap()
  replayLaunchTap()
  expect(opened).toHaveBeenCalledOnce()
})
