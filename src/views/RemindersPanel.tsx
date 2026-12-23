import { useState } from 'react'
import { dateFormatter } from '../formatters'
import type { MonitorController } from '../useMonitor'
import { ActionIcon } from './ActionIcon'
import { ReminderAction, type ReminderRequest } from './monitorPanels'

const shortDate = dateFormatter({ day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const dateText = (date: string) => shortDate.format(new Date(`${date}T12:00:00Z`))

/** The user's own dated notes about the portfolio or a holding. */
export function RemindersPanel({ controller, request, due = 0 }: { controller: MonitorController; request?: ReminderRequest; due?: number }) {
  const [count, setCount] = useState(4)
  const today = new Date(controller.now + 19_800_000).toISOString().slice(0, 10)
  const reminders = controller.events.filter((event) => event.reminder)
  const inactive = controller.events.filter((event) => !event.reminder)

  return <section aria-labelledby="monitor-reminders-heading">
    <div className="mp-section-head mp-feature-head">
      <div className="mp-feature-title"><span className="mp-heading-mark" aria-hidden="true"><ActionIcon name="bell" /></span><h2 id="monitor-reminders-heading">Reminders</h2>{due > 0 && <span className="mp-head-count">{due} due</span>}</div>
      <ReminderAction controller={controller} request={request} />
    </div>
    {reminders.length > 0 ? <div className="mp-personal-reminders">{reminders.slice(0, count).map((event) => <div className="mp-agenda-event" data-due={event.date <= today || undefined} key={event.id}>
      <div className="mp-reminder-date"><time dateTime={event.date}>{dateText(event.date)}</time>{event.date <= today && <span>{event.date === today ? 'Today' : 'Overdue'}</span>}</div>
      <div><strong>{event.title}</strong><span>{event.holding}</span></div>
      <button className="mp-small-action" type="button" aria-label={`Turn off reminder: ${event.title}`} onClick={() => controller.toggleReminder(event.id)}>Turn off</button>
    </div>)}{reminders.length > count && <button className="mp-show-more" type="button" onClick={() => setCount((value) => value + 6)}>Show {Math.min(6, reminders.length - count)} more</button>}</div>
      : <p className="mp-empty">Add a reminder for a date you want to remember.</p>}
    {inactive.length > 0 && <details className="pa-inactive-reminders"><summary>Inactive reminders</summary>{inactive.map((event) => <div className="mp-agenda-event" key={event.id}>
      <div><strong>{event.title}</strong><span>{event.holding} · {dateText(event.date)}</span></div>
      <div className="mp-reminder-actions"><button type="button" className="mp-small-action" onClick={() => controller.toggleReminder(event.id)}>Restore</button><button type="button" className="mp-small-action mp-reminder-delete" aria-label={`Delete inactive reminder: ${event.title}`} onClick={() => controller.deleteInactiveReminder(event.id)}>Delete</button></div>
    </div>)}</details>}
  </section>
}
