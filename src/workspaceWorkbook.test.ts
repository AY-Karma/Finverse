// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import * as XLSX from '@e965/xlsx'
import { parseSpreadsheetWithDiagnostics } from './spreadsheet'
import { loadSettings } from './store'
import { createWorkspaceArchive, parseWorkspaceArchive } from './workspaceArchive'
import { readWorkspaceWorkbook, workspaceWorkbook } from './workspaceWorkbook'
import type { Position } from './types'

const position = (id: string, name: string): Position => ({ id, ticker: 'TCS', name, type: 'stock', exchange: 'NSE', currency: 'INR', isin: 'INE467B01029', quantity: 0.1 + 0.2, buyPrice: 100, invested: 30, lastPrice: 120 })
const archive = () => createWorkspaceArchive([{ id: 'a', name: '=SUM(A1) _x000D_ बही 😀', importedAt: 1_790_000_000_000, positions: Array.from({ length: 400 }, (_, index) => position(`h${index}`, `Holding _x0041_ ₹ ${index}\n`)) }],
  loadSettings(), [{ at: 1_790_000_000_000, value: 36, invested: 30, pnl: 6, holdingCount: 1 }], { rules: [], events: [], alerts: [] })
const open = (file: ArrayBuffer) => XLSX.read(file, { type: 'array' })
const save = (book: XLSX.WorkBook) => XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer

describe('Excel workspace backup', () => {
  it('restores exactly what was exported, also after another program saves the file again', () => {
    const original = archive(), file = workspaceWorkbook(original)
    expect(open(file).Sheets['Backup data'].B4).toBeDefined()
    for (const copy of [file, save(open(file))]) expect(JSON.parse(readWorkspaceWorkbook(copy))).toEqual(JSON.parse(JSON.stringify(original)))
    expect(parseWorkspaceArchive(readWorkspaceWorkbook(file)).archive.folios[0].positions).toHaveLength(400)
  })

  it('lists holdings as numbers and names as text, never as formulas', () => {
    const sheet = open(workspaceWorkbook(archive())).Sheets.Holdings
    expect(sheet.A2).toMatchObject({ t: 's' })
    expect(sheet.A2.f).toBeUndefined()
    expect(XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet)[0]).toMatchObject({ Symbol: 'TCS', Invested: 30, 'Statement price': 120 })
  })

  it('refuses a changed data sheet and a workbook that is not a backup', () => {
    const book = open(workspaceWorkbook(archive()))
    book.Sheets['Backup data'].B3.v = book.Sheets['Backup data'].B3.v.slice(1)
    expect(() => readWorkspaceWorkbook(save(book))).toThrow('changed or is incomplete')
    const other = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(other, XLSX.utils.aoa_to_sheet([['Symbol']]), 'Holdings')
    expect(() => readWorkspaceWorkbook(save(other))).toThrow('not a Finverse backup')
  })

  it('is not imported as a broker file', () => {
    expect(() => parseSpreadsheetWithDiagnostics(workspaceWorkbook(archive()))).toThrow('Use Restore backup')
  })
})
