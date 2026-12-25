import { workspaceWritesBlocked } from './workspaceStorage'

export const LAUNCH_SCREEN_KEY = 'finverse:launch-screen:v1'
const MAX_LENGTH = 300_000
const SETTLE_MS = 4_000
/** What Overview.tsx and MarketMood.tsx show while they load; their tests hold these to it. */
const PERFORMANCE_PLACEHOLDER = '<div class="portfolio-performance-placeholder">Preparing portfolio performance…</div>'
export const MOOD_PLACEHOLDER = `<div class="market-mood-pending"><span class="panel-title" id="market-mood-title">Market mood</span><div class="skeleton-rows" role="status" aria-label="Loading market mood">${'<div aria-hidden="true"><i></i><i></i></div>'.repeat(5)}</div></div>`

/** What the screen was drawn from. The page's launch script (index.html) compares the same records before showing it. */
function source() {
  const folios = localStorage.getItem('finverse:folios') ?? ''
  let hash = 0
  for (let index = 0; index < folios.length; index += 1) hash = Math.imul(hash, 31) + folios.charCodeAt(index) | 0
  return { folios: hash, settings: localStorage.getItem('finverse:settings') }
}

/** Holdings changed or removed on another screen must not linger in the copy. */
function dropStaleCopy(): void {
  const raw = localStorage.getItem(LAUNCH_SCREEN_KEY)
  if (raw && (JSON.parse(raw) as { folios: number }).folios !== source().folios) localStorage.removeItem(LAUNCH_SCREEN_KEY)
}

/**
 * Keeps a copy of Overview as it was last shown. index.html paints it the moment the app opens, and React replaces it
 * with the live screen. It holds nothing the saved workspace does not, and hidden values are saved hidden.
 */
export function saveLaunchScreen(): void {
  try {
    if (workspaceWritesBlocked()) return
    if (window.location.pathname !== '/app') { dropStaleCopy(); return }
    const shell = document.querySelector<HTMLElement>('#root > .app-shell')
    // The welcome screen needs no copy: it is part of the page.
    if (!shell || !shell.querySelector('.overview-body')) { localStorage.removeItem(LAUNCH_SCREEN_KEY); return }
    // The app always opens on the first ledger page, unfiltered and unsorted with its menus closed, so the copy must too.
    if (shell.querySelector('.overview-body[data-changed], .ledger-page-button[aria-label="Previous page"]:not(:disabled)')) { dropStaleCopy(); return }
    const copy = shell.cloneNode(true) as HTMLElement
    copy.querySelectorAll('details[open]').forEach((node) => node.removeAttribute('open'))
    // Only what the first screenful can show, which is all there is time to see: no rows below it, other screens,
    // dialogs or charts under the holdings.
    const rows = '.ledger-mobile-item, .table--ledger tbody tr'
    const copied = copy.querySelectorAll(rows)
    shell.querySelectorAll(rows).forEach((row, index) => {
      if (row.getBoundingClientRect().top + window.scrollY > window.innerHeight) copied[index].remove()
    })
    // The sidebar's year ranges are worked out after the app opens, and Back to Research belongs to the last visit.
    copy.querySelectorAll('dialog, [role="dialog"], [hidden], .sidebar-ranges, .main > button, .overview-body > :not(:first-child), .pull-refresh').forEach((node) => node.remove())
    // Wide screens put the charts first. Both load after the app opens, so the copy holds the placeholders it opens with.
    copy.querySelectorAll('.panel--portfolio').forEach((panel) => { panel.innerHTML = PERFORMANCE_PLACEHOLDER })
    copy.querySelectorAll('.market-mood-layout').forEach((layout) => { layout.outerHTML = MOOD_PLACEHOLDER })
    // A failed refresh belongs to the last visit; the app opens without it.
    copy.querySelectorAll('.market-refresh-issue').forEach((issue) => { issue.textContent = '' })
    copy.querySelectorAll('.market-mood-empty').forEach((empty) => { empty.parentElement!.outerHTML = MOOD_PLACEHOLDER })
    copy.querySelectorAll('[role="status"], [role="alert"]').forEach((node) => node.removeAttribute('role'))
    copy.setAttribute('aria-hidden', 'true')
    copy.dataset.launch = ''
    const root = document.documentElement
    const raw = JSON.stringify({ ...source(), at: Date.now(), width: window.innerWidth, style: root.getAttribute('style') ?? '', density: root.dataset.density, html: copy.outerHTML })
    if (raw.length > MAX_LENGTH) localStorage.removeItem(LAUNCH_SCREEN_KEY)
    else localStorage.setItem(LAUNCH_SCREEN_KEY, raw)
  } catch {
    // It is only a head start: the app opens without it, and it never takes room the workspace needs.
    try { localStorage.removeItem(LAUNCH_SCREEN_KEY) } catch { /* storage unavailable */ }
  }
}

/** Saves the screen once it has settled and whenever the app is left. */
export function keepLaunchScreen(): () => void {
  const timer = window.setTimeout(saveLaunchScreen, SETTLE_MS)
  const leave = () => { if (document.hidden) saveLaunchScreen() }
  document.addEventListener('visibilitychange', leave)
  window.addEventListener('pagehide', saveLaunchScreen)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', leave)
    window.removeEventListener('pagehide', saveLaunchScreen)
  }
}

/** A tab or the import button tapped on the launch screen opens as soon as the live screen can answer. */
export function replayLaunchTap(): void {
  const page = window as Window & { finverseTap?: string }
  const tapped = page.finverseTap
  page.finverseTap = undefined
  if (!tapped) return
  const buttons = [...document.querySelectorAll<HTMLElement>('#root .nav-item, #root .btn--import')]
  buttons.find((button) => tapped === 'import' ? button.matches('.btn--import') : button.getAttribute('aria-label') === tapped)?.click()
}
