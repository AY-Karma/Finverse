import * as XLSX from '@e965/xlsx'
import { MAX_WORKSPACE_ARCHIVE_BYTES, type WorkspaceArchive } from './workspaceArchive'
import { BACKUP_DATA_SHEET, preflightZip } from './spreadsheet'
import { assetTypeLabel, instrumentLabel } from './instruments'

type Cell = string | number | boolean | Date | null | undefined
type Column = [title: string, width: number, format?: string]

/** Excel holds at most 32,767 characters in a cell. */
const CHUNK = 32_000
const MONEY = '#,##0.00', TIME = 'dd mmm yyyy hh:mm', PERCENT = '0.00%'
const DATA_NOTE = 'Finverse restores from this sheet only. Do not edit, sort or delete it.'

const time = (at: number | undefined) => at === undefined ? null : new Date(at)
/** Excel dates have no time zone, so write the clock time this device shows. */
const serial = (date: Date) => (date.getTime() - date.getTimezoneOffset() * 60_000) / 86_400_000 + 25_569

function addTable(book: XLSX.WorkBook, name: string, columns: Column[], rows: Cell[][]) {
  if (!rows.length) return
  const sheet = XLSX.utils.aoa_to_sheet([columns.map(([title]) => title), ...rows.map((row) => row.map((cell) => cell instanceof Date ? serial(cell) : cell ?? null))])
  columns.forEach(([, , format], column) => {
    if (!format) return
    for (let row = 1; row <= rows.length; row++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })]
      if (cell?.t === 'n') cell.z = format
    }
  })
  sheet['!cols'] = columns.map(([, wch]) => ({ wch }))
  sheet['!autofilter'] = { ref: sheet['!ref']! }
  XLSX.utils.book_append_sheet(book, sheet, name)
}

/** One workbook that people can read and Finverse can restore: readable tables, then the exact backup split across cells. */
export function workspaceWorkbook(archive: WorkspaceArchive): ArrayBuffer {
  const { folios, snapshots, monitor, ledger = [] } = archive
  const book = XLSX.utils.book_new()
  const accounts = new Map(folios.map((folio) => [folio.id, folio.name]))

  const about = XLSX.utils.aoa_to_sheet([
    ['Finverse backup'],
    ['Exported', serial(new Date(archive.exportedAt))],
    ['Accounts', folios.length],
    ['Holdings', folios.reduce((sum, folio) => sum + folio.positions.length, 0)],
    ['Tracked balances', snapshots.length],
    [],
    ['To restore', 'In Finverse, open Settings, choose Restore backup and pick this file.'],
    ['Editing', `Changes to these sheets are not restored. Finverse reads only the "${BACKUP_DATA_SHEET}" sheet.`],
    ['Privacy', 'This file is not encrypted. Keep it private.'],
  ])
  about.B2.z = TIME
  about['!cols'] = [{ wch: 18 }, { wch: 80 }]
  XLSX.utils.book_append_sheet(book, about, 'About')

  addTable(book, 'Holdings', [['Account', 24], ['Symbol', 16], ['Name', 40], ['Type', 13], ['ISIN', 15], ['Exchange', 10], ['Quantity', 12], ['Average cost', 14, MONEY], ['Invested', 16, MONEY], ['Statement price', 16, MONEY], ['Statement value', 16, MONEY], ['Gain', 16, MONEY], ['Gain %', 10, PERCENT], ['Currency', 10], ['Sector', 22], ['Industry', 22], ['Fund house', 24], ['Category', 18], ['Sub-category', 20], ['Folio', 18]],
    folios.flatMap((folio) => folio.positions.map((position) => {
      const value = position.lastPrice === null ? null : position.quantity * position.lastPrice
      const gain = value === null ? null : value - position.invested
      return [folio.name, instrumentLabel(position), position.name, assetTypeLabel(position.type), position.isin, position.exchange, position.quantity, position.buyPrice, position.invested, position.lastPrice, value, gain,
        gain === null || !position.invested ? null : gain / position.invested, position.currency ?? position.reportedCurrency, position.sector, position.industry, position.amc, position.category, position.subCategory, position.folio]
    })))
  addTable(book, 'Accounts', [['Account', 24], ['Holdings', 10], ['Invested', 16, MONEY], ['Imported', 19, TIME], ['Statement date', 15], ['File', 34], ['Last reviewed', 19, TIME]],
    folios.map((folio) => [folio.name, folio.positions.length, folio.positions.reduce((sum, position) => sum + position.invested, 0), time(folio.importedAt), folio.statement?.statementDate, folio.statement?.fileName, time(folio.reviewedAt)]))
  addTable(book, 'Balance history', [['Date', 19, TIME], ['Value', 16, MONEY], ['Invested', 16, MONEY], ['Gain', 16, MONEY], ['Holdings', 10]],
    snapshots.map((item) => [time(item.at), item.value, item.invested, item.pnl, item.holdingCount]))
  addTable(book, 'Transactions', [['Date', 12], ['Account', 24], ['Type', 16], ['Symbol', 16], ['ISIN', 15], ['Quantity', 12], ['Amount', 16, MONEY]],
    ledger.map((item) => [item.date, accounts.get(item.accountId) ?? item.accountId, item.type, item.ticker, item.isin, item.quantity, item.amount]))
  addTable(book, 'SIPs', [['Scheme', 48], ['Amount', 14, MONEY], ['Day of month', 13], ['Next instalment', 16], ['Provider', 18], ['Paused', 9], ['Recorded instalments', 21]],
    (monitor.sipPlans ?? []).map((plan) => [plan.schemeName, plan.amount, plan.day, plan.start, plan.provider, plan.paused ? 'Yes' : 'No', plan.instalments?.filter((item) => item.status === 'recorded').length ?? 0]))
  addTable(book, 'Watch rules', [['Holding', 36], ['Condition', 18], ['Threshold', 14], ['Active', 9]],
    monitor.rules.map((rule) => [rule.holding, { price_above: 'Price above', price_below: 'Price below', daily_move: 'Daily move %' }[rule.condition], rule.threshold, rule.active ? 'Yes' : 'No']))
  addTable(book, 'Reminders', [['Date', 12], ['Holding', 36], ['Reminder', 60]], monitor.events.map((event) => [event.date, event.holding, event.title]))
  addTable(book, 'Alerts', [['Date', 19, TIME], ['Holding', 36], ['Alert', 44], ['Reason', 60], ['Status', 11]], monitor.alerts.map((alert) => [time(alert.at), alert.holding, alert.title, alert.reason, alert.state]))
  addTable(book, 'News', [['Published', 19, TIME], ['Headline', 80], ['Source', 24], ['Seen', 19, TIME], ['Saved', 19, TIME]],
    (monitor.reading?.articles ?? []).map((article) => [time(article.item.publishedAt), article.item.title, article.item.source, time(article.seenAt), time(article.savedAt)]))

  // Plain ASCII without "_x" survives being saved again by Excel, which rewrites some characters and _xHHHH_ sequences.
  const json = JSON.stringify(archive).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).replace(/_x/g, '\\u005fx')
  const parts = Array.from({ length: Math.ceil(json.length / CHUNK) }, (_, index) => [index + 1, json.slice(index * CHUNK, (index + 1) * CHUNK)])
  const data = XLSX.utils.aoa_to_sheet([[DATA_NOTE], ['Characters', json.length], ...parts])
  data['!cols'] = [{ wch: 14 }, { wch: 60 }]
  XLSX.utils.book_append_sheet(book, data, BACKUP_DATA_SHEET)
  return XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer
}

/** The backup's JSON, for parseWorkspaceArchive to check as it would a .json backup. */
export function readWorkspaceWorkbook(file: ArrayBuffer): string {
  if (file.byteLength > MAX_WORKSPACE_ARCHIVE_BYTES) throw new Error('Workspace backups must be 10 MB or smaller.')
  preflightZip(file)
  const sheet = XLSX.read(file, { type: 'array', sheets: BACKUP_DATA_SHEET }).Sheets[BACKUP_DATA_SHEET]
  if (!sheet) throw new Error('This workbook is not a Finverse backup. To add broker holdings, use Import holdings.')
  const [, size, ...rows] = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, blankrows: false })
  const json = rows.filter((row) => typeof row[0] === 'number' && typeof row[1] === 'string').sort((a, b) => Number(a[0]) - Number(b[0])).map((row) => row[1]).join('')
  if (!json || size?.[1] !== json.length) throw new Error(`The "${BACKUP_DATA_SHEET}" sheet was changed or is incomplete. Use an unedited backup file.`)
  // Escaping makes the text longer than the .json form, so measure the backup itself.
  try { return JSON.stringify(JSON.parse(json)) } catch { throw new Error(`The "${BACKUP_DATA_SHEET}" sheet was changed or is incomplete. Use an unedited backup file.`) }
}
