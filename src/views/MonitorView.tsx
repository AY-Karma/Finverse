import { useEffect, useState } from 'react'
import { PullToRefresh } from './PullToRefresh'
import { holdingIdentity } from '../monitor'
import { useMonitor } from '../useMonitor'
import { useStore } from '../useStore'
import { useMarketEvents } from '../useMarketEvents'
import type { MarketEvent } from '../marketEvents'
import { quoteKey } from '../valuation'
import { MonitorToast } from './MonitorToast'
import { MonitorNewsPanel } from './MonitorNewsPanel'
import { MonitorIpos } from './MonitorIpos'
import { IpoWatchRules } from './IpoWatchRules'
import { PortfolioWelcome } from './PortfolioWelcome'
import { CompanyUpdates } from './CompanyUpdates'
import { EconomicCalendar } from './EconomicCalendar'
import { MonitorCalendar, useCalendarTab } from './MonitorCalendar'
import { MonitorCompanyContext } from './MonitorCompanyContext'
import { ReminderAction, RulesPanel, type ReminderRequest, type RuleRequest } from './monitorPanels'
import './monitor.css'
import './overviewNotifications.css'

export function MonitorView({ onRequestImport, initialQuery = '' }: { onRequestImport: () => void; initialQuery?: string }) {
  const controller = useMonitor()
  const { liveQuotes, workspaceReadOnly } = useStore()
  const hasPortfolio = controller.positions.length > 0
  const [tab, setTab] = useCalendarTab(hasPortfolio)
  const [contextId, setContextId] = useState('')
  // Company events load only while their tab or a company's details are open.
  const { feed, loading, pending: eventsPending, refresh: refreshEvents } = useMarketEvents(controller.positions, controller.allowExternalData && (tab === 'company' || contextId !== ''), controller.hideValues, true)
  const [ruleRequest, setRuleRequest] = useState<RuleRequest>()
  const [reminderRequest, setReminderRequest] = useState<ReminderRequest>()
  const [newsSelection, setNewsSelection] = useState({ identity: '', revision: 0 })
  const contextPosition = !controller.hideValues ? controller.positions.find((position) => position.id === contextId) : undefined
  useEffect(() => { if (controller.hideValues) setContextId('') }, [controller.hideValues])

  const openIdentity = (identity: string) => {
    if (controller.hideValues) return
    const matches = controller.positions.filter((position) => holdingIdentity(position) === identity)
    if (matches.length === 1) setContextId(matches[0].id)
  }
  const remind = (event: MarketEvent) => {
    setReminderRequest((current) => ({ holdingId: event.holdingId, title: event.title, date: event.date, revision: (current?.revision ?? 0) + 1 }))
  }
  const openNews = (identity: string) => {
    setNewsSelection((current) => ({ identity, revision: current.revision + 1 }))
    setContextId('')
    window.requestAnimationFrame(() => {
      const heading = document.getElementById('monitor-news-heading')
      heading?.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' })
      heading?.focus({ preventScroll: true })
    })
  }

  const calendar = <MonitorCalendar tab={tab} onTab={setTab} hasPortfolio={hasPortfolio} action={tab === 'company' && <ReminderAction controller={controller} request={reminderRequest} />}>
    {tab === 'ipos' ? <MonitorIpos allowed={controller.allowExternalData} watchedIds={controller.hideValues ? [] : controller.ipoWatches.map((watch) => watch.id)} onWatch={controller.addIpoWatch} onUnwatch={controller.deleteIpoWatch} watchReadOnly={workspaceReadOnly || controller.hideValues} />
      : tab === 'economy' ? <EconomicCalendar allowed={controller.allowExternalData} now={controller.now} followedDays={controller.follows.days} onToggleDay={controller.toggleFollowedDay} readOnly={workspaceReadOnly} />
      : <CompanyUpdates controller={controller} feed={feed} loading={loading} pending={eventsPending} onRemind={remind} onOpenHolding={setContextId} onRetry={refreshEvents} />}
  </MonitorCalendar>

  // Public IPOs and the economic calendar stay usable before an import, in place of the welcome illustration.
  if (!hasPortfolio) return <div className="mp-page">
    <PortfolioWelcome variant="monitor" onRequestImport={onRequestImport}>
      <div className="mp-welcome-calendar">{calendar}</div>
    </PortfolioWelcome>
    {controller.ipoWatches.length > 0 && <div className="mp-panel mp-watch-rules" id="monitor-watch-rules"><IpoWatchRules controller={controller} /></div>}
    <MonitorToast message={controller.statusMessage} revision={controller.statusRevision} />
  </div>

  return <div className="mp-page">
    <header className="mp-hero"><div className="mp-hero-main">
      <div><h1 className="page-title">Monitor</h1><p>{controller.allowExternalData ? 'Your news, market calendar and watches.' : 'Market data paused · reload this tab'}</p></div>
      <button className={`icon-btn mp-refresh${controller.refreshing ? ' icon-btn--spinning' : ''}`} type="button" aria-label={controller.refreshing ? 'Refreshing prices' : 'Refresh prices'} title="Refresh prices and company events" disabled={controller.refreshing || !controller.allowExternalData} onClick={() => { void controller.refresh(); refreshEvents() }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
      </button>
      <PullToRefresh onRefresh={() => { refreshEvents(); return controller.refresh() }} disabled={controller.refreshing || !controller.allowExternalData} />
    </div></header>
    <nav className="mp-section-links" aria-label="Monitor sections"><a href="#monitor-news-heading">News</a><a href="#monitor-calendar">Calendar</a><a href="#monitor-watch-rules">Watches</a></nav>
    <div className="mp-content-flow" data-has-portfolio="true">
      <div className="mp-monitor-content">
        <MonitorNewsPanel initialQuery={initialQuery} selectedIdentity={newsSelection.identity} selectedRevision={newsSelection.revision} reading={controller.reading} onReadingChange={controller.updateReading} onOpenHolding={openIdentity} readOnly={workspaceReadOnly} />
        {calendar}
      </div>
      <aside className="mp-monitor-sidebar" aria-label="Watch rules">
        <div className="mp-panel mp-watch-rules" id="monitor-watch-rules"><RulesPanel controller={controller} request={ruleRequest} /><IpoWatchRules controller={controller} /></div>
      </aside>
    </div>
    {contextPosition && <MonitorCompanyContext key={contextPosition.id} position={contextPosition} quote={liveQuotes[quoteKey(contextPosition)]} controller={controller} events={feed.events} onClose={() => setContextId('')}
      onWatch={() => { setRuleRequest((current) => ({ holdingId: contextPosition.id, revision: (current?.revision ?? 0) + 1 })); setContextId('') }}
      onRemind={() => { setTab('company'); setReminderRequest((current) => ({ holdingId: contextPosition.id, revision: (current?.revision ?? 0) + 1 })); setContextId('') }}
      onNews={() => openNews(holdingIdentity(contextPosition))} />}
    <MonitorToast message={controller.statusMessage} revision={controller.statusRevision} />
  </div>
}
