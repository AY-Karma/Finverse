import { useEffect, useRef } from 'react'
import { istClock, istShortDay } from '../formatters'
import { isMarketOpen } from '../live'
import { getMarketCalendarInfo } from '../marketCalendar'
import './marketStatus.css'

interface Props {
  externalEnabled: boolean
  now: Date
  issue?: string | null
  issueRole?: 'status' | 'alert'
}

const DAY_MS = 86_400_000
/** A holiday further away than this is not worth a line yet. */
const HOLIDAY_NOTICE_DAYS = 7

/** The market's state in a line; the sessions and holidays behind it open on tap. Wider screens also say what happens next. */
export function MarketStatus({ externalEnabled, now, issue, issueRole = 'status' }: Props) {
  const panel = useRef<HTMLDetailsElement>(null)
  const open = isMarketOpen(now)
  const { available, year, holidays, lastSessionClose, nextSessionOpen } = getMarketCalendarInfo(now)
  const holiday = holidays[0]
  const holidayToday = holiday?.daysAway === 0
  const state = !externalEnabled ? 'Prices paused' : open ? 'Market open' : holidayToday ? `Closed for ${holiday.name}` : 'Market closed'
  // Regular and Muhurat sessions both end at 15:30 IST, which is 10:00 UTC.
  const closesAt = open ? new Date(new Date(now).setUTCHours(10, 0, 0, 0)) : null
  const next = closesAt ? `Closes ${istClock.format(closesAt)}` : nextSessionOpen && `Opens ${dayName(nextSessionOpen, now)} ${istClock.format(nextSessionOpen)}`

  useEffect(() => {
    const dismiss = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) panel.current?.removeAttribute('open') }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])

  return <div className="overview-market-status">
    <details ref={panel} className={`market-status${open ? ' is-open' : ''}`} onKeyDown={(event) => {
      if (event.key === 'Escape') { panel.current?.removeAttribute('open'); panel.current?.querySelector('summary')?.focus({ preventScroll: true }) }
    }}>
      <summary title="Market sessions and holidays">
        <i className="market-status-dot" aria-hidden="true" />
        <span className="market-status-line">
          <span role="status">{state}</span>
          {next && <span className="market-status-next">{next}</span>}
        </span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </summary>
      <section className="market-status-panel" aria-label="Market sessions and holidays">
        {!externalEnabled && <p>Showing imported prices.</p>}
        {available ? <dl>
          {closesAt && <Session label="Closes today" at={closesAt} />}
          <Session label="Last close" at={lastSessionClose} />
          <Session label="Next open" at={nextSessionOpen} />
          {holiday && holiday.daysAway <= HOLIDAY_NOTICE_DAYS && <div>
            <dt>{holidayToday ? 'Holiday today' : 'Next holiday'}</dt>
            <dd>
              {holiday.name}
              <small><time dateTime={holiday.date}>{istShortDay.format(new Date(`${holiday.date}T00:00:00+05:30`))}</time>{!holidayToday && ` · in ${holiday.daysAway} ${holiday.daysAway === 1 ? 'day' : 'days'}`}</small>
            </dd>
          </div>}
        </dl> : <p>{year} holiday calendar unavailable. Check NSE for dates.</p>}
      </section>
    </details>
    <span className="market-refresh-issue hint down" role={issue ? issueRole : undefined} aria-hidden={!issue || undefined}>{issue}</span>
  </div>
}

/** Sessions are never a week apart, so a weekday is enough; the panel has the date. */
function dayName(at: Date, now: Date): string {
  const day = istShortDay.format(at)
  if (day === istShortDay.format(now)) return 'today'
  return day === istShortDay.format(new Date(now.getTime() + DAY_MS)) ? 'tomorrow' : day.slice(0, 3)
}

function Session({ label, at }: { label: string; at: Date | null }) {
  return <div>
    <dt>{label}</dt>
    <dd>{at ? <time dateTime={at.toISOString()}>{istShortDay.format(at)}, {istClock.format(at)} IST</time> : 'Check NSE calendar'}</dd>
  </div>
}
