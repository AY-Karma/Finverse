import { useEffect, useState } from 'react'
import { PullToRefresh } from './PullToRefresh'
import { holdingIdentity } from '../monitor'
import { useMonitor } from '../useMonitor'
import { useStore } from '../useStore'
import { quoteKey } from '../valuation'
import { MonitorToast } from './MonitorToast'
import { MonitorNewsPanel } from './MonitorNewsPanel'
import { PortfolioWelcome } from './PortfolioWelcome'
import { EconomicCalendar } from './EconomicCalendar'
import { MonitorCalendar, useMonitorAnchors } from './MonitorCalendar'
import { MonitorCompanyContext } from './MonitorCompanyContext'
import { RemindersPanel } from './RemindersPanel'
import { MonitorSections } from './MonitorSections'
import { RulesPanel, useRuleObservations, type ReminderRequest, type RuleRequest } from './monitorPanels'
import './monitor.css'
import './overviewNotifications.css'

export function MonitorView({ onRequestImport, initialQuery = '' }: { onRequestImport: () => void; initialQuery?: string }) {
  const controller = useMonitor()
  const { liveQuotes, workspaceReadOnly } = useStore()
  const hasPortfolio = controller.positions.length > 0
  useMonitorAnchors()
  const [contextId, setContextId] = useState('')
  const [ruleRequest, setRuleRequest] = useState<RuleRequest>()
  const [reminderRequest, setReminderRequest] = useState<ReminderRequest>()
  const [newsRefresh, setNewsRefresh] = useState(0)
  const [newsSelection, setNewsSelection] = useState({ identity: '', revision: 0 })
  const contextPosition = !controller.hideValues ? controller.positions.find((position) => position.id === contextId) : undefined
  useEffect(() => { if (controller.hideValues) setContextId('') }, [controller.hideValues])
  const observations = useRuleObservations(controller)
  const triggered = controller.hideValues ? 0 : [...observations.values()].filter((observation) => observation.state === 'Active' && observation.matched).length
  const today = new Date(controller.now + 19_800_000).toISOString().slice(0, 10)
  const due = controller.events.filter((event) => event.reminder && event.date <= today).length
  const refresh = () => {
    setNewsRefresh((revision) => revision + 1)
    return controller.refresh()
  }

  const openIdentity = (identity: string) => {
    if (controller.hideValues) return
    const matches = controller.positions.filter((position) => holdingIdentity(position) === identity)
    if (matches.length === 1) setContextId(matches[0].id)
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

  const calendar = <MonitorCalendar>
    <EconomicCalendar allowed={controller.allowExternalData} now={controller.now} followedDays={controller.follows.days} onToggleDay={controller.toggleFollowedDay} readOnly={workspaceReadOnly} />
  </MonitorCalendar>

  // The economic calendar stays usable before an import, in place of the welcome illustration.
  if (!hasPortfolio) return <div className="mp-page">
    <PortfolioWelcome variant="monitor" onRequestImport={onRequestImport}>
      <div className="mp-welcome-calendar">{calendar}</div>
    </PortfolioWelcome>
    <MonitorToast message={controller.statusMessage} revision={controller.statusRevision} />
  </div>

  return <div className="mp-page">
    <header className="mp-hero"><div className="mp-hero-main">
      <div><h1 className="page-title">Monitor</h1><p>{!controller.allowExternalData ? 'Market data paused · reload this tab'
        : triggered || due ? <>
          {triggered > 0 && <a href="#monitor-watch-rules">{triggered} {triggered === 1 ? 'watch' : 'watches'} triggered</a>}
          {triggered > 0 && due > 0 && ' · '}
          {due > 0 && <a href="#monitor-reminders">{due} {due === 1 ? 'reminder' : 'reminders'} due</a>}
        </> : 'Your watches, reminders, key dates and news.'}</p></div>
      <button className={`icon-btn mp-refresh${controller.refreshing ? ' icon-btn--spinning' : ''}`} type="button" aria-label={controller.refreshing ? 'Refreshing prices and news' : 'Refresh prices and news'} title="Refresh prices and news" disabled={controller.refreshing || !controller.allowExternalData} onClick={() => { void refresh() }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
      </button>
      <PullToRefresh onRefresh={refresh} disabled={controller.refreshing || !controller.allowExternalData} />
    </div></header>
    <MonitorSections triggered={triggered} due={due} />
    <div className="mp-content-flow">
      <div className="mp-monitor-own">
        <div className="mp-panel mp-watch-rules" id="monitor-watch-rules"><RulesPanel controller={controller} request={ruleRequest} /></div>
        <div className="mp-panel" id="monitor-reminders"><RemindersPanel controller={controller} request={reminderRequest} /></div>
        {calendar}
      </div>
      <MonitorNewsPanel initialQuery={initialQuery} selectedIdentity={newsSelection.identity} selectedRevision={newsSelection.revision} refreshRevision={newsRefresh} reading={controller.reading} onReadingChange={controller.updateReading} onOpenHolding={openIdentity} readOnly={workspaceReadOnly} />
    </div>
    {contextPosition && <MonitorCompanyContext key={contextPosition.id} position={contextPosition} quote={liveQuotes[quoteKey(contextPosition)]} controller={controller} onClose={() => setContextId('')}
      onWatch={() => { setRuleRequest((current) => ({ holdingId: contextPosition.id, revision: (current?.revision ?? 0) + 1 })); setContextId('') }}
      onRemind={() => { setReminderRequest((current) => ({ holdingId: contextPosition.id, revision: (current?.revision ?? 0) + 1 })); setContextId('') }}
      onNews={() => openNews(holdingIdentity(contextPosition))} />}
    <MonitorToast message={controller.statusMessage} revision={controller.statusRevision} />
  </div>
}
