import { Activity, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { loadedView, loadView } from './viewModules'
import { NAVIGATE_ANCHOR_EVENT } from './views/MonitorCalendar'
import type { Position } from './types'
import type { View } from './useStore'
import { IdleWhenHidden, useStore } from './useStore'
import { livePace } from './livePace'
import { applyTheme } from './theme'
import { entryRoute, pathForView } from './entryRoute'
import { ActionIcon } from './views/ActionIcon'
import { MarketStoriesEntry } from './views/MarketStoriesEntry'
import { NotFound } from './NotFound'
import { loadIpos } from './ipos'
import { installSheetDismiss } from './sheetDismiss'
import { installTouchTitles } from './touchTitles'


const PortfolioImportDialog = lazy(() => import('./views/PortfolioImportDialog').then((module) => ({ default: module.PortfolioImportDialog })))

function preloadView(view: View, externalEnabled: boolean) {
  void loadView(view).catch(() => { /* Navigation retries a failed preload. */ })
  if (view === 'holdings' && externalEnabled) void loadIpos().catch(() => {})
}

const NAV: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'insights', label: 'Insights' },
  { id: 'holdings', label: 'Monitor' },
  { id: 'research', label: 'Research' },
  { id: 'settings', label: 'Settings' },
]

function scrollToTop() {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
}

export default function App({ initialView }: { initialView: View }) {
  const [view, setView] = useState<View>(initialView)
  const [notFound, setNotFound] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importVisited, setImportVisited] = useState(false)
  const [importAccountId, setImportAccountId] = useState<string>()
  const [visitedViews, setVisitedViews] = useState(() => new Set<View>([initialView]))
  const [monitorQuery, setMonitorQuery] = useState('')
  const [researchReturn, setResearchReturn] = useState(false)
  const researchUrl = useRef(initialView === 'research' ? window.location.pathname + window.location.search : '/app/research')
  const rememberResearchUrl = useCallback((url: string) => { researchUrl.current = url }, [])
  const { settings } = useStore()

  const [viewError, setViewError] = useState<View | null>(null)

  // Each screen keeps its own scroll position, like the tabs of a phone app.
  const scrollPositions = useRef(new Map<View, number>())
  const shownView = useRef(view)
  const restoreScroll = useRef(true)
  const rememberScroll = (restore: boolean) => {
    scrollPositions.current.set(shownView.current, window.scrollY)
    restoreScroll.current = restore
  }
  useLayoutEffect(() => {
    if (shownView.current === view) return
    shownView.current = view
    if (restoreScroll.current) window.scrollTo(0, scrollPositions.current.get(view) ?? 0)
  }, [view])

  useEffect(() => {
    const removeSheetDismiss = installSheetDismiss()
    const removeTouchTitles = installTouchTitles()
    return () => { removeSheetDismiss(); removeTouchTitles() }
  }, [])
  const navigation = useRef(0)

  // A screen opens only once its code is ready, so it never appears as a placeholder that is swapped later.
  const navigate = useCallback((nextView: View, anchor?: string, afterShow?: () => void) => {
    const request = ++navigation.current
    const show = () => { if (request !== navigation.current) return; showView(nextView, anchor); afterShow?.() }
    loadView(nextView).then(show, () => { setViewError(nextView); show() })
  }, [])

  const showView = useCallback((nextView: View, anchor?: string) => {
    if (window.location.pathname === '/app/research') researchUrl.current = window.location.pathname + window.location.search
    const nextPath = (nextView === 'research' ? researchUrl.current : pathForView(nextView)) + (anchor ? `#${anchor}` : '')
    if (window.location.pathname + window.location.search + window.location.hash !== nextPath) window.history.pushState({}, '', nextPath)
    setVisitedViews((visited) => visited.has(nextView) ? visited : new Set([...visited, nextView]))
    if (nextView === 'holdings') setMonitorQuery('')
    setResearchReturn(false)
    setNotFound(false)
    rememberScroll(!anchor)
    setView(nextView)
    // An already-open screen reacts to its anchor (for example a Monitor calendar tab).
    if (anchor) window.setTimeout(() => window.dispatchEvent(new CustomEvent(NAVIGATE_ANCHOR_EVENT, { detail: anchor })))
  }, [])

  // The entry screen is normally loaded before the first render; load it here when the app is mounted directly.
  const [, setLoadedRevision] = useState(0)
  useEffect(() => {
    if (loadedView(view)) return
    let active = true
    loadView(view).then(() => { if (active) setLoadedRevision((revision) => revision + 1) }, () => { if (active) setViewError(view) })
    return () => { active = false }
  }, [view])

  useEffect(() => {
    // Load the remaining screens in the background so later navigation is instant.
    const timer = window.setTimeout(() => NAV.forEach((item) => void loadView(item.id).catch(() => {})), 1500)
    return () => window.clearTimeout(timer)
  }, [])

  const openFromResearch = (nextView: View, position?: Position) => {
    navigate(nextView, undefined, () => {
      if (nextView === 'holdings') setMonitorQuery(position?.name || position?.ticker || '')
      setResearchReturn(true)
    })
  }

  const openPortfolioImport = (accountId?: string) => {
    setImportAccountId(accountId)
    setImportVisited(true)
    setImportOpen(true)
  }

  const requestPortfolioImport = () => {
    navigate('overview')
    openPortfolioImport()
  }

  useEffect(() => {
    const onPopState = () => {
      const route = entryRoute(window.location.pathname, window.location.search)
      if (route.landing) {
        window.location.reload()
        return
      }
      setNotFound(route.notFound === true)
      if (route.notFound) {
        setImportOpen(false)
        return
      }
      if (route.redirectTo) window.history.replaceState({}, '', route.redirectTo)
      const request = ++navigation.current
      const show = () => {
        if (request !== navigation.current) return
        setVisitedViews((visited) => visited.has(route.view) ? visited : new Set([...visited, route.view]))
        rememberScroll(!window.location.hash)
        setView(route.view)
      }
      loadView(route.view).then(show, () => { setViewError(route.view); show() })
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // Reflect theme + density across the whole app as soon as it loads or changes.
  useEffect(() => {
    applyTheme({
      density: settings.density,
      mode: settings.mode,
    })
  }, [settings.density, settings.mode])

  // Settings shows no live prices, so equity polling pauses there and catches up on return.
  useEffect(() => { livePace.setDemand(view !== 'settings') }, [view])

  // Focus outlines are opt-in; CSS hides every focus ring while this is off.
  useEffect(() => {
    document.documentElement.dataset.focusRings = settings.focusRings !== false ? 'on' : 'off'
  }, [settings.focusRings])

  if (notFound) return <NotFound />

  const Overview = loadedView('overview')
  const MonitorView = loadedView('holdings')
  const ResearchView = loadedView('research')
  const InsightsView = loadedView('insights')
  const SettingsView = loadedView('settings')
  const unavailable = (target: View, label: string) => <div className="view-loading" role="alert">
    <p>{label} could not be loaded.</p>
    <button type="button" className="btn btn--secondary btn--small" onClick={() => { setViewError(null); navigate(target) }}>Try again</button>
  </div>

  return (
    <MarketStoriesEntry navigate={navigate}>{(highlightsEntry) => <AppShell view={view} navigate={navigate} highlightsEntry={highlightsEntry}>
      <main className="main" id="main-content" tabIndex={-1}>
        {researchReturn && view !== 'research' && <button className="btn btn--ghost btn--small" type="button" onClick={() => navigate('research')}><ActionIcon name="research" />Back to Research</button>}
        {NAV.filter((item) => item.id !== 'settings' && visitedViews.has(item.id)).map((item) => (
          <Activity key={item.id} mode={view === item.id ? 'visible' : 'hidden'}>
            <IdleWhenHidden visible={view === item.id}>
            <div className={item.id === 'overview' ? 'overview-sections' : undefined} hidden={view !== item.id}>
              {item.id === 'overview' && (Overview ? <Overview onGoTo={navigate} onRequestImport={requestPortfolioImport} highlightsEntry={highlightsEntry} /> : viewError === item.id && unavailable(item.id, item.label))}
              {item.id === 'research' && (ResearchView ? <ResearchView active={view === 'research'} onUrlChange={rememberResearchUrl} onGoTo={openFromResearch} onRequestImport={requestPortfolioImport} /> : viewError === item.id && unavailable(item.id, item.label))}
              {item.id === 'holdings' && (MonitorView ? <MonitorView initialQuery={monitorQuery} onRequestImport={requestPortfolioImport} /> : viewError === item.id && unavailable(item.id, item.label))}
              {item.id === 'insights' && (InsightsView ? <InsightsView onRequestImport={requestPortfolioImport} /> : viewError === item.id && unavailable(item.id, item.label))}
            </div>
            </IdleWhenHidden>
          </Activity>
        ))}
        {view === 'settings' && (SettingsView ? <SettingsView onRequestImport={openPortfolioImport} /> : viewError === 'settings' && unavailable('settings', 'Settings'))}
      </main>
      {importVisited && <Suspense fallback={<div className="view-loading" role="status">Opening import…</div>}><PortfolioImportDialog open={importOpen} accountId={importAccountId} onClose={() => setImportOpen(false)} /></Suspense>}
    </AppShell>}</MarketStoriesEntry>
  )
}

// Phones held sideways are wide enough for the desktop shell but too short for its sidebar: show it as an icon rail.
const LANDSCAPE_PHONE = '(min-width: 769px) and (max-height: 500px) and (pointer: coarse)'

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false)
  useEffect(() => {
    const list = window.matchMedia?.(query)
    if (!list) return
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}

function AppShell({ view, navigate, highlightsEntry, children }: { view: View; navigate: (view: View, anchor?: string) => void; highlightsEntry: ReactNode; children: ReactNode }) {
  const [collapsedByUser, setSidebarCollapsed] = useState(false)
  const landscapePhone = useMediaQuery(LANDSCAPE_PHONE)
  const sidebarCollapsed = collapsedByUser || landscapePhone
  const { settings, setSettings } = useStore()
  return (
    <div className={`app-shell${sidebarCollapsed ? ' app-shell--collapsed' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <aside className="sidebar">
        <div className="sidebar-head">
          <button className="brand brand--home" type="button" onClick={() => view === 'overview' ? scrollToTop() : navigate('overview')} title="Go to Overview">
            <img className="brand-mark" src="/favicon.svg?v=2" alt="" width={30} height={30} />
            <div>
              <div className="brand-name">Finverse</div>
              <div className="brand-sub">Portfolio workspace</div>
            </div>
          </button>
          <button
            type="button"
            className={`icon-btn shell-privacy-toggle${settings.hideValues ? ' icon-btn--active' : ''}`}
            onClick={() => setSettings({ ...settings, hideValues: !settings.hideValues })}
            title={settings.hideValues ? 'Reveal portfolio values' : 'Hide portfolio values'}
            aria-label={settings.hideValues ? 'Reveal portfolio values' : 'Hide portfolio values'}
            aria-pressed={settings.hideValues}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {settings.hideValues ? <><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M14.1 5.6A11.4 11.4 0 0 1 22 12c-.9 1.9-2.5 4.1-4.6 5.6M13.4 17A10.9 10.9 0 0 1 2 12c1.3-2.7 3.6-5.4 7.1-6.7" /><path d="M4 20 20 4" /></> : <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>}
            </svg>
          </button>
        </div>

        <nav className="nav" id="workspace-navigation" aria-label="Workspace">
          <div className="nav-heading">
            <span className="nav-label">Workspace</span>
            {!landscapePhone && <button type="button" className="sidebar-toggle" onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed} aria-controls="workspace-navigation">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 3v18" /><path className="sidebar-toggle-chevron" d="m16 8-4 4 4 4" /></svg>
            </button>}
          </div>
          {NAV.map((item) => (
            <button
              key={item.id}
              className={`nav-item${view === item.id ? ' nav-item--active' : ''}`}
              aria-current={view === item.id ? 'page' : undefined}
              aria-label={item.label}
              title={sidebarCollapsed ? item.label : undefined}
              onPointerEnter={() => preloadView(item.id, settings.allowExternalData)}
              onFocus={() => preloadView(item.id, settings.allowExternalData)}
              onTouchStart={() => preloadView(item.id, settings.allowExternalData)}
              onClick={() => view === item.id ? scrollToTop() : navigate(item.id)}
            >
              <span className="nav-item-icon"><ActionIcon name={item.id} /></span>
              <span className="nav-item-label">
                {item.label}
              </span>
            </button>
          ))}
        </nav>
        {highlightsEntry}
      </aside>
      {children}
    </div>
  )
}
