import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useStore, type View } from '../useStore'
import { useMediaQuery } from '../useMediaQuery'
import { holdingMoveToday } from '../holdingMarketMoves'
import { isMarketOpen } from '../live'
import { portfolioDataLabels } from '../portfolioDataLabels'
import { privateValue } from '../privacy'
import { formatCurrency, gainTone, signedCurrency, signedPercent } from '../valuation'
import { ActionIcon } from './ActionIcon'
import './sidebar.css'

// Phones held sideways are wide enough for the desktop shell but too short for its sidebar: show it as an icon rail.
const LANDSCAPE_PHONE = '(min-width: 769px) and (max-height: 500px) and (pointer: coarse)'
const COLLAPSED_KEY = 'finverse:sidebar-collapsed'
const MAX_MOVES = 5

function savedCollapsed(): boolean {
  try { return localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
}

export function Sidebar({ items, view, navigate, onReselect, preload, highlightsEntry, children }: {
  items: readonly { id: View; label: string }[]
  view: View
  navigate: (view: View, anchor?: string) => void
  /** The open screen was picked again. */
  onReselect: () => void
  preload: (view: View, externalEnabled: boolean) => void
  highlightsEntry: ReactNode
  children: ReactNode
}) {
  const [collapsedByUser, setCollapsedByUser] = useState(savedCollapsed)
  const landscapePhone = useMediaQuery(LANDSCAPE_PHONE)
  const collapsed = collapsedByUser || landscapePhone
  const { settings, setSettings } = useStore()
  const toggle = () => {
    try { localStorage.setItem(COLLAPSED_KEY, collapsedByUser ? '0' : '1') } catch { /* It still collapses for this visit. */ }
    setCollapsedByUser(!collapsedByUser)
  }
  const open = (target: View) => view === target ? onReselect() : navigate(target)
  const privacyLabel = settings.hideValues ? 'Reveal portfolio values' : 'Hide portfolio values'
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar'

  return (
    <div className={`app-shell${collapsed ? ' app-shell--collapsed' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <aside className="sidebar">
        <div className="sidebar-head">
          <button className="brand brand--home" type="button" onClick={() => open('overview')} title="Go to Overview">
            <img className="brand-mark" src="/favicon.svg?v=2" alt="" width={30} height={30} />
            <span className="brand-name">Finverse</span>
          </button>
          <button
            type="button"
            className={`icon-btn shell-privacy-toggle${settings.hideValues ? ' icon-btn--active' : ''}`}
            onClick={() => setSettings({ ...settings, hideValues: !settings.hideValues })}
            title={privacyLabel}
            aria-label={privacyLabel}
            aria-pressed={settings.hideValues}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {settings.hideValues ? <><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M14.1 5.6A11.4 11.4 0 0 1 22 12c-.9 1.9-2.5 4.1-4.6 5.6M13.4 17A10.9 10.9 0 0 1 2 12c1.3-2.7 3.6-5.4 7.1-6.7" /><path d="M4 20 20 4" /></> : <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>}
            </svg>
          </button>
          {!landscapePhone && <button type="button" className="sidebar-toggle" onClick={toggle} aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed} aria-controls="workspace-navigation">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 3v18" /><path className="sidebar-toggle-chevron" d="m16 8-4 4 4 4" /></svg>
          </button>}
        </div>
        {!collapsed && <SidebarPortfolio />}

        <nav className="nav" id="workspace-navigation" aria-label="Workspace" style={{ '--nav-active': items.findIndex((item) => item.id === view) } as CSSProperties}>
          <i className="nav-thumb" aria-hidden="true" />
          {items.map((item) => (
            <button
              key={item.id}
              className={`nav-item${view === item.id ? ' nav-item--active' : ''}`}
              aria-current={view === item.id ? 'page' : undefined}
              aria-label={item.label}
              title={collapsed ? item.label : undefined}
              onPointerEnter={() => preload(item.id, settings.allowExternalData)}
              onFocus={() => preload(item.id, settings.allowExternalData)}
              onTouchStart={() => preload(item.id, settings.allowExternalData)}
              onClick={() => open(item.id)}
            >
              <span className="nav-item-icon"><ActionIcon name={item.id} /></span>
              <span className="nav-item-label">{item.label}</span>
            </button>
          ))}
        </nav>
        {!collapsed && <SidebarMoves onOpen={() => open('insights')} />}
        {highlightsEntry}
      </aside>
      {children}
    </div>
  )
}

/** The total and its latest move, in view on every screen. */
function SidebarPortfolio() {
  const { snapshot, settings } = useStore()
  const [marketOpen, setMarketOpen] = useState(() => isMarketOpen())
  useEffect(() => {
    const timer = window.setInterval(() => setMarketOpen(isMarketOpen()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  if (!snapshot.positions.length) return null
  const hidden = settings.hideValues
  const { sessionValue, isPartialSession } = portfolioDataLabels(snapshot)
  const value = snapshot.pricedCount ? formatCurrency(snapshot.currentValue) : '—'
  const when = snapshot.dailyChangeDate === holdingMoveToday() ? 'today' : 'last session'

  return <section className="sidebar-portfolio" aria-label="Portfolio value">
    <span className="sidebar-caption">Portfolio</span>
    <strong className={value.length > 13 ? 'is-long' : undefined}>{privateValue(value, hidden)}</strong>
    {sessionValue != null && <span className="sidebar-move">
      <b className={hidden ? undefined : gainTone(sessionValue)}>{hidden ? privateValue('', true) : `${signedCurrency(sessionValue)}${!isPartialSession && snapshot.dailyChangePct != null ? ` (${signedPercent(snapshot.dailyChangePct)})` : ''}`}</b>
      <span>{isPartialSession ? `${when}, so far` : when}</span>
    </span>}
    <span className={`sidebar-market${!settings.allowExternalData ? ' sidebar-market--paused' : marketOpen ? ' is-open' : ''}`}><i aria-hidden="true" />{!settings.allowExternalData ? 'Prices paused' : marketOpen ? 'Market open' : 'Market closed'}</span>
  </section>
}

/** The holdings whose price moved most in the latest session; hidden with the rest of the portfolio's details. */
function SidebarMoves({ onOpen }: { onOpen: () => void }) {
  const { snapshot, settings } = useStore()
  const moves = useMemo(() => snapshot.contributions
    .flatMap((item) => item.dailyPriceChangePct ? [{ id: item.id, label: item.symbol, change: item.dailyPriceChangePct }] : [])
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, MAX_MOVES), [snapshot.contributions])
  if (settings.hideValues || !moves.length) return null
  return <button type="button" className="sidebar-moves" onClick={onOpen} aria-label={`Biggest moves: ${moves.map((move) => `${move.label} ${signedPercent(move.change)}`).join(', ')}. Open Insights`}>
    <span className="sidebar-caption">Biggest moves</span>
    {moves.map((move) => <span className="sidebar-moves-row" key={move.id}><span title={move.label}>{move.label}</span><b className={move.change > 0 ? 'up' : 'down'}>{signedPercent(move.change)}</b></span>)}
  </button>
}
