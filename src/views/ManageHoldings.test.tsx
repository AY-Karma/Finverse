// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Folio, Position } from '../types'
import { ManageHoldings } from './ManageHoldings'

const state = vi.hoisted(() => ({
  folios: [] as Folio[], positions: [] as Position[],
  settings: { hideValues: false, allowExternalData: false },
  previewFile: vi.fn(), commitImport: vi.fn(), commitImports: vi.fn(), removeFolio: vi.fn(),
  exportPortfolio: vi.fn(), undoLastImport: vi.fn(), undoImportFolioId: null as string | null,
  confirmFolioUnchanged: vi.fn(),
  liveQuotes: {}, refreshNow: vi.fn(), marketDataRefreshing: false, marketDataResult: null, workspaceReadOnly: false,
}))
vi.mock('../useStore', () => ({ useStore: () => state }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const position: Position = { id: 'holding', ticker: 'ABC', name: 'ABC', type: 'stock', quantity: 1, buyPrice: 100, lastPrice: 100, invested: 100 }
const folio: Folio = { id: 'import-one', name: 'holdings.xlsx', positions: [position], importedAt: 1234 }

beforeEach(() => {
  vi.clearAllMocks()
  state.commitImport.mockResolvedValue(true)
  state.commitImports.mockResolvedValue(true)
  state.undoLastImport.mockResolvedValue(true)
  state.confirmFolioUnchanged.mockResolvedValue(undefined)
  state.folios = [folio]
  state.positions = [position]
  state.undoImportFolioId = folio.id
  state.settings.hideValues = false
})

describe('holdings management', () => {
  describe.each([['desktop', false], ['phone', true]])('actions on %s', (_layout, phone) => {
    const container = document.createElement('div')
    let root: ReturnType<typeof createRoot>
    const onRequestImport = vi.fn()
    const labels = () => [...container.querySelectorAll('.manage-tiles button')].map((button) => button.textContent)
    const tile = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.manage-tiles button')].find((button) => button.textContent === label)!
    const render = () => act(async () => root.render(<ManageHoldings onRequestImport={onRequestImport} reviewOpen={false} onReviewListings={vi.fn()} />))
    beforeEach(() => {
      vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
      root = createRoot(container)
    })
    afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals() })

    it('shows every available action without opening a menu', async () => {
      await render()
      expect(labels()).toEqual(['Import', 'Export', 'Back up', 'Restore', 'Undo'])
      expect(container.querySelector('[aria-label="More holdings actions"]')).toBeNull()
      state.undoImportFolioId = null
      await render()
      expect(labels()).toEqual(['Import', 'Export', 'Back up', 'Restore'])
      state.folios = []; state.positions = []
      await render()
      expect(labels()).toEqual(['Import', 'Back up', 'Restore'])
    })

    it('runs each action, asks twice before undoing and keeps names private', async () => {
      state.settings.hideValues = true
      await render()
      await act(async () => tile('Import').click())
      expect(onRequestImport).toHaveBeenCalledExactlyOnceWith()
      await act(async () => tile('Export').click())
      await act(async () => tile('Back up').click())
      expect(state.exportPortfolio.mock.calls).toEqual([['csv'], ['backup']])
      const chooseFile = vi.spyOn(container.querySelector<HTMLInputElement>('input[type="file"]')!, 'click')
      await act(async () => tile('Restore').click())
      expect(chooseFile).toHaveBeenCalledOnce()
      expect(container.querySelector('.manage-tiles')!.innerHTML).not.toContain(folio.name)
      await act(async () => tile('Undo').click())
      expect(state.undoLastImport).not.toHaveBeenCalled()
      await act(async () => tile('Confirm').click())
      expect(state.undoLastImport).toHaveBeenCalledOnce()
    })
  })

  it('shows every imported file on phones without expanding and keeps details private when hidden', async () => {
    state.folios = [folio, { ...folio, id: 'funds', name: 'funds.xlsx', positions: [position, { ...position, id: 'fund' }] }]
    state.positions = state.folios.flatMap((item) => item.positions)
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const container = document.createElement('div')
    const root = createRoot(container)
    const render = () => act(async () => root.render(<ManageHoldings onRequestImport={vi.fn()} reviewOpen={false} onReviewListings={vi.fn()} />))
    try {
      await render()
      expect(container.querySelector('.portfolio-facts-total')?.textContent).toBe('3 holdings from 2 files')
      const files = [...container.querySelectorAll<HTMLDetailsElement>('.import-file')]
      expect(files.map((file) => file.open)).toEqual([false, false])
      expect(files.map((file) => file.querySelector('.import-file-name')?.textContent)).toEqual(['holdings.xlsx', 'funds.xlsx'])
      expect(files.map((file) => file.querySelector('.import-file-count')?.textContent)).toEqual(['1 holding', '2 holdings'])
      expect(files[1].querySelector('.folio-review-actions')?.textContent).toContain('Update')
      state.settings.hideValues = true
      await act(async () => root.render(<ManageHoldings key="hidden" onRequestImport={vi.fn()} reviewOpen={false} onReviewListings={vi.fn()} />))
      expect(container.querySelector('.portfolio-facts-total')).toBeNull()
      expect(container.querySelector('.import-files')?.textContent).not.toMatch(/funds\.xlsx|holding/)
      expect(container.querySelector('.portfolio-fact-value')).toBeNull()
    } finally {
      await act(async () => root.unmount())
      vi.unstubAllGlobals()
    }
  })

  it('groups sources in one portfolio and keeps targeted update and delete together', async () => {
    state.folios = [folio, { ...folio, id: 'funds', name: 'funds.xlsx', positions: [{ ...position, id: 'fund', type: 'mutual-fund' }] }]
    state.positions = state.folios.flatMap((item) => item.positions)
    const onRequestImport = vi.fn()
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<ManageHoldings onRequestImport={onRequestImport} reviewOpen={false} onReviewListings={vi.fn()} />))
      expect(container.querySelectorAll('.imported-portfolio')).toHaveLength(1)
      expect(container.querySelector('.imported-portfolio-copy')?.textContent).toBe('Imported portfolio2 holdings')
      expect(container.querySelector('.import-source-files > summary')?.textContent).toContain('Source files (×2), 2 files')
      expect(container.querySelector<HTMLDetailsElement>('.import-source-files')?.open).toBe(false)
      const actions = container.querySelectorAll('.import-source-files .folio-review-actions')
      expect(actions).toHaveLength(2)
      const update = actions[1].querySelector<HTMLButtonElement>('button')!
      const remove = actions[1].querySelector<HTMLButtonElement>('.btn-remove')!
      expect(remove.textContent).toBe('Remove')
      await act(async () => update.click())
      expect(onRequestImport).toHaveBeenCalledExactlyOnceWith('funds')
      await act(async () => remove.click())
      expect(state.removeFolio).not.toHaveBeenCalled()
      expect(actions[1].querySelector('.btn-remove--armed')).toBe(remove)
      await act(async () => remove.click())
      expect(state.removeFolio).toHaveBeenCalledExactlyOnceWith('funds')
    } finally { await act(async () => root.unmount()) }
  })

  it('keeps the latest statement comparison available on the saved account', async () => {
    state.folios = [{ ...folio, positions: [{ ...position, quantity: 2 }], statement: { id: 'next', fileName: 'next.csv', statementDate: '2026-02-01', completeness: 'complete' },
      previousRevision: { statement: { id: 'previous', fileName: 'previous.csv', statementDate: '2026-01-01', completeness: 'complete' }, importedAt: 123, positions: [position] } }]
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<ManageHoldings onRequestImport={vi.fn()} reviewOpen={false} onReviewListings={vi.fn()} />))
      const comparison = container.querySelector('.statement-changes')!
      expect(comparison.querySelector('summary strong')?.textContent).toBe('Changes since last import')
      expect(comparison.textContent).toContain('Quantity 1 → 2')
      expect(comparison.textContent).toContain('2026-01-01 → 2026-02-01')
      state.settings.hideValues = true
      await act(async () => root.render(<ManageHoldings onRequestImport={vi.fn()} reviewOpen={false} onReviewListings={vi.fn()} />))
      expect(comparison.textContent).toContain('Statement changes hidden')
      expect(comparison.innerHTML).not.toContain('ABC')
    } finally { await act(async () => root.unmount()) }
  })

  it('targets the selected folio for update and reports failed or successful unchanged confirmations', async () => {
    const onRequestImport = vi.fn()
    const container = document.createElement('div')
    const root = createRoot(container)
    const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === text)!
    try {
      await act(async () => root.render(<ManageHoldings onRequestImport={onRequestImport} reviewOpen={false} onReviewListings={vi.fn()} />))
      await act(async () => button('Update folio').click())
      expect(onRequestImport).toHaveBeenCalledExactlyOnceWith(folio.id)
      state.confirmFolioUnchanged.mockRejectedValueOnce(new Error('Storage full'))
      await act(async () => button('Holdings unchanged').click())
      expect(container.querySelector('[role="alert"]')?.textContent).toBe('Storage full')
      expect(container.textContent).not.toContain('Marked fresh')
      await act(async () => button('Holdings unchanged').click())
      expect(state.confirmFolioUnchanged).toHaveBeenLastCalledWith(folio.id)
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(container.textContent).toContain('Marked fresh')
    } finally { await act(async () => root.unmount()) }
  })

  it('masks account identities and import details while preserving removal and undo targets', async () => {
    state.settings.hideValues = true
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<ManageHoldings onRequestImport={vi.fn()} reviewOpen={false} onReviewListings={vi.fn()} />))
      expect(container.innerHTML).not.toContain(folio.name)
      expect(container.textContent).toContain('Import details hidden')
      expect(container.textContent).not.toContain('1 holding')
      expect(container.querySelector('.folio-facts')).toBeNull()
      expect(container.querySelector('.listing-review-copy')?.textContent).toContain('Listing details are hidden.')
      expect(container.querySelector('.import-health')).toBeNull()
      const remove = container.querySelector<HTMLButtonElement>('.folio-list .btn-remove')!
      expect(remove.getAttribute('aria-label')).toBe('Remove ••••••')
      await act(async () => remove.click())
      expect(container.innerHTML).not.toContain(folio.name)
      await act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Delete ?')!.click())
      expect(state.removeFolio).toHaveBeenCalledExactlyOnceWith(folio.id)
      await act(async () => container.querySelector<HTMLButtonElement>('.undo-import')!.click())
      await act(async () => container.querySelector<HTMLButtonElement>('.undo-import')!.click())
      expect(state.undoLastImport).toHaveBeenCalledOnce()
    } finally { await act(async () => root.unmount()) }
  })

  it('keeps confirmed undo available after a failed save and describes persistent account undo', async () => {
    state.undoLastImport.mockResolvedValueOnce(false)
    const container = document.createElement('div')
    const root = createRoot(container)
    const undo = () => container.querySelector<HTMLButtonElement>('.undo-import')!
    try {
      await act(async () => root.render(<ManageHoldings onRequestImport={vi.fn()} reviewOpen={false} onReviewListings={vi.fn()} />))
      expect(undo().title).toContain('after reload')
      expect(undo().title).not.toContain('this session')
      await act(async () => undo().click())
      await act(async () => undo().click())
      expect(state.undoLastImport).toHaveBeenCalledOnce()
      expect(undo().getAttribute('aria-label')).toBe('Confirm undo')
      await act(async () => undo().click())
      expect(state.undoLastImport).toHaveBeenCalledTimes(2)
      expect(undo().getAttribute('aria-label')).toBe('Undo import')
    } finally { await act(async () => root.unmount()) }
  })
})
