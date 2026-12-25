import { Activity, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { lazyPanel } from './lazyPanel'
import { loadedView, loadView } from './viewModules'
import { preloadViewsWhenIdle } from './preloadViews'
import { NAVIGATE_ANCHOR_EVENT } from './views/MonitorCalendar'
import { RESEARCH_RESELECT_EVENT } from './views/useResearchNavigation'
import type { Position } from './types'
import type { View } from './useStore'
import { IdleWhenHidden, useStore } from './useStore'
import { livePace } from './livePace'
import { applyTheme } from './theme'
import { entryRoute, pathForView } from './entryRoute'
import { keepLaunchScreen, replayLaunchTap } from './launchScreen'
import { ActionIcon } from './views/ActionIcon'
import { MarketStoriesEntry } from './views/MarketStoriesEntry'
import { Sidebar } from './views/Sidebar'
import { NotFound } from './NotFound'
import { installSheetDismiss } from './sheetDismiss'
import { installTouchTitles } from './touchTitles'


const PortfolioImportDialog = lazyPanel(() => import('./views/PortfolioImportDialog').then((module) => module.PortfolioImportDialog),
  <div className="view-loading" role="status">Opening import…</div>)

function preloadView(view: View) {
  void loadView(view).catch(() => { /* Navigation retries a failed preload. */ })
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
  useEffect(() => {
    replayLaunchTap()
    return keepLaunchScreen()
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
    // An already-open screen reacts to its anchor (for example Monitor's reminders).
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
    // Research is drawn hidden, as if already visited, so its first visit does not wait for the whole screen. Its
    // effects, and with them any request, start only when it is opened. The other screens gain nothing from this.
    return preloadViewsWhenIdle(NAV.map((item) => item.id), () => {
      if (loadedView('research')) startTransition(() => setVisitedViews((visited) => visited.has('research') ? visited : new Set([...visited, 'research'])))
    })
  }, [])

  const openFromResearch = (nextView: View, position?: Position) => {
    navigate(nextView, undefined, () => {
      if (nextView === 'holdings') setMonitorQuery(position?.name || position?.ticker || '')
      setResearchReturn(true)
    })
  }

  const openHolding = (id: string) => {
    const url = `/app/research?holding=${encodeURIComponent(id)}`
    if (view === 'research') {
      window.history.pushState({}, '', url)
      window.dispatchEvent(new PopStateEvent('popstate'))
      scrollToTop()
      return
    }
    researchUrl.current = url
    navigate('research')
  }

  // Tapping the open tab goes one level up first, like a phone app: an open holding returns to the list.
  const reselect = () => {
    if (view === 'research' && !window.dispatchEvent(new CustomEvent(RESEARCH_RESELECT_EVENT, { cancelable: true }))) return
    scrollToTop()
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
  // After a new release the old screen files are gone, so when a retry fails too, only a reload can open the screen.
  const retryView = (target: View) => {
    setViewError(null)
    loadView(target).then(() => navigate(target), () => {
      if (navigator.onLine === false) setViewError(target)
      else window.location.assign(pathForView(target))
    })
  }
  const unavailable = (target: View, label: string) => <div className="view-loading" role="alert">
    <p>{label} could not be loaded.</p>
    <button type="button" className="btn btn--secondary btn--small" onClick={() => retryView(target)}>Try again</button>
  </div>

  return (
    <MarketStoriesEntry navigate={navigate}>{(highlightsEntry) => <Sidebar items={NAV} view={view} navigate={navigate} onReselect={reselect} preload={preloadView} openHolding={openHolding} highlightsEntry={highlightsEntry}>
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
      {importVisited && <PortfolioImportDialog open={importOpen} accountId={importAccountId} onClose={() => setImportOpen(false)} />}
    </Sidebar>}</MarketStoriesEntry>
  )
}
