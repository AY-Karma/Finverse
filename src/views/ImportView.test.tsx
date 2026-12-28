// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Folio, LiveQuote, Position } from '../types'
import type { ImportPreview } from '../useStore'
import { normalizePosition } from '../instruments'
import { PRIVATE_VALUE_MASK } from '../privacy'
import { ImportView } from './ImportView'

const state = vi.hoisted(() => ({
  previewFile: vi.fn(), commitImport: vi.fn(), commitImports: vi.fn(),
  folios: [] as Folio[], positions: [] as Position[], liveQuotes: {} as Record<string, LiveQuote>,
  settings: { currency: 'INR' as const, allowExternalData: false, hideValues: false },
  removeFolio: vi.fn(), undoLastImport: vi.fn(), undoImportFolioId: null, exportPortfolio: vi.fn(),
}))
vi.mock('../useStore', () => ({ useStore: () => state }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const holding = (quantity = 10, lastPrice = 120): Position => normalizePosition({
  id: 'holding', ticker: 'HDFCBANK', name: 'HDFC Bank', type: 'stock', currency: 'INR',
  quantity, buyPrice: 100, lastPrice, invested: quantity * 100,
})
const account = (): Folio => ({
  id: 'account-one', name: 'Main account', importedAt: 1234, positions: [holding()],
  statement: { id: 'statement-one', fileName: 'previous.csv', statementDate: '2020-10-01', completeness: 'complete' },
})
const preview = (overrides: Partial<ImportPreview> = {}): ImportPreview => ({
  id: 'preview', fileName: 'holdings.csv', positions: [holding(8, 130)],
  duplicateCount: 0, unmatchedCount: 0, rejectedCount: 0, issues: [], createdAt: Date.now(), ...overrides,
})
const CONFIRMATION = 'This is my latest full statement'
const roots: Root[] = []

beforeEach(() => {
  vi.resetAllMocks()
  state.folios = []
  state.positions = []
  state.liveQuotes = {}
  state.settings = { currency: 'INR', allowExternalData: false, hideValues: false }
  state.commitImport.mockResolvedValue(true)
  state.commitImports.mockResolvedValue(true)
})
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
})

async function renderImport(onImported?: () => void, targetAccountId?: string) {
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  await act(async () => root.render(<ImportView onImported={onImported} targetAccountId={targetAccountId} />))
  const button = (label: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === label)!
  const field = (label: string) => [...container.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector('input,select') as HTMLInputElement | HTMLSelectElement
  async function change(label: string, value: string) {
    const element = field(label)
    const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
      element.dispatchEvent(new Event(element instanceof HTMLInputElement ? 'input' : 'change', { bubbles: true }))
    })
  }
  async function upload(files = [new File(['Ticker'], 'holdings.csv')]) {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { configurable: true, value: files })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  }
  async function replace(date = '2020-10-02') {
    await act(async () => button('Update existing').click())
    if (date) await change('Statement date', date)
    await act(async () => field(CONFIRMATION).click())
  }
  return { container, root, button, field, change, upload, replace }
}

describe('statement import review', () => {

  it('replaces the file picker with the review and goes back to it', async () => {
    state.previewFile.mockResolvedValue(preview())
    const view = await renderImport()
    expect(view.button('Zerodha')).toBeUndefined()
    expect(view.container.querySelector('.import-brokers')).not.toBeNull()
    expect(view.container.querySelector('.import-review')).toBeNull()
    await view.upload()
    expect(view.container.querySelector('.import-drop')).toBeNull()
    expect(view.container.querySelector('.import-brokers')).toBeNull()
    // A first import has no other account to choose from.
    expect(view.button('Update existing')).toBeUndefined()
    await act(async () => view.button('Back').click())
    expect(view.container.querySelector('.import-drop')).not.toBeNull()
  })

  it('keeps every required step beside the pinned save button', async () => {
    state.folios = [account()]
    state.previewFile.mockResolvedValue(preview())
    const view = await renderImport()
    await view.upload()
    const footer = view.container.querySelector('.import-footer')!
    expect(footer.contains(view.button('Add 1 holding'))).toBe(true)
    await act(async () => view.button('Update existing').click())
    expect(footer.contains(view.field(CONFIRMATION))).toBe(true)
    expect(footer.contains(view.button('Update account'))).toBe(true)
  })

  it('opens an account update ready for that account and accepts one file only', async () => {
    state.folios = [account(), { ...account(), id: 'account-two', name: 'Second' }]
    state.previewFile.mockResolvedValue(preview())
    const view = await renderImport(undefined, 'account-two')
    expect(view.container.querySelector('h2')?.textContent).toBe('Update Second')
    await view.upload([new File(['a'], 'a.csv'), new File(['b'], 'b.csv')])
    expect(state.previewFile).not.toHaveBeenCalled()
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain('Choose one file')
    await view.upload()
    // The account is already known, so it is not asked for again.
    expect(view.button('New account')).toBeUndefined()
    expect(view.container.querySelector('select')).toBeNull()
    expect(view.button('Update account').disabled).toBe(true)
  })

  it('shows complete large monetary totals', async () => {
    state.previewFile.mockResolvedValue(preview({ positions: [{ ...holding(), quantity: 10000, invested: 3129186, lastPrice: 350.3403 }] }))
    const view = await renderImport()
    await view.upload()
    const summary = view.container.querySelector('.import-summary')!.textContent
    expect(summary).toContain('₹35,03,403')
    expect(summary).toContain('1 holding · ₹31,29,186 invested')
    expect(state.commitImport).not.toHaveBeenCalled()
  })

  it('redacts identities and alias input when privacy changes without changing the import payload', async () => {
    state.folios = [account()]
    const parsed = preview()
    state.previewFile.mockResolvedValue(parsed)
    const view = await renderImport()
    await view.upload()
    await view.change('Account name', 'Private account alias')
    expect(view.container.textContent).toContain('HDFCBANK')
    state.settings.hideValues = true
    await act(async () => view.root.render(<ImportView />))
    for (const secret of ['HDFCBANK', 'holdings.csv', 'Main account', 'Private account alias']) {
      expect(view.container.innerHTML).not.toContain(secret)
    }
    expect(view.field('Account name').value).toBe('')
    expect(view.field('Account name').disabled).toBe(true)
    state.settings.hideValues = false
    await act(async () => view.root.render(<ImportView />))
    expect(view.field('Account name').value).toBe('Private account alias')
    state.settings.hideValues = true
    await act(async () => view.root.render(<ImportView />))
    await act(async () => view.button('Add 1 holding').click())
    expect(state.commitImport).toHaveBeenCalledExactlyOnceWith(parsed, expect.objectContaining({ accountAlias: 'Private account alias' }))
  })

  it('masks target accounts, removed and changed holdings in a private replacement review', async () => {
    const current = account()
    current.positions.push(normalizePosition({ ...holding(), id: 'sold', ticker: 'SOLD', providerSymbol: 'SOLD.NS' }))
    state.folios = [current]
    const parsed = preview()
    state.previewFile.mockResolvedValue(parsed)
    const view = await renderImport()
    await view.upload()
    await view.replace()
    state.settings.hideValues = true
    await act(async () => view.root.render(<ImportView />))
    for (const secret of ['HDFCBANK', 'SOLD', 'holdings.csv', 'Main account']) {
      expect(view.container.innerHTML).not.toContain(secret)
    }
    await act(async () => view.button('Update account').click())
    expect(state.commitImport).toHaveBeenCalledExactlyOnceWith(parsed, expect.objectContaining({ accountId: 'account-one', operation: 'replace' }))
  })

  it('redacts file parsing errors in visible and live-region messages until privacy is disabled', async () => {
    state.previewFile.mockRejectedValue(new Error('HDFCBANK cost is invalid'))
    state.settings.hideValues = true
    const view = await renderImport()
    await view.upload()
    expect(view.container.innerHTML).not.toContain('HDFCBANK')
    expect(view.container.innerHTML).not.toContain('holdings.csv')
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain('Import needs attention')
    state.settings.hideValues = false
    await act(async () => view.root.render(<ImportView />))
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain('holdings.csv: HDFCBANK cost is invalid')
  })

  it('shows rejected rows and permits accepted holdings only as another account', async () => {
    const parsed = preview({ rejectedCount: 1, issues: [{ sheet: 'Sheet1', row: 3, field: 'Cost', message: 'Enter a numeric cost.' }] })
    state.folios = [account()]
    state.previewFile.mockResolvedValue(parsed)
    const view = await renderImport()
    await view.upload()
    expect(view.container.textContent).toContain('1 row could not be read')
    expect(view.container.textContent).toContain('Sheet1, row 3, Cost: Enter a numeric cost.')
    expect(state.commitImport).not.toHaveBeenCalled()
    await act(async () => view.button('Update existing').click())
    expect(view.button('Update account').disabled).toBe(true)
    expect(view.container.textContent).not.toContain(CONFIRMATION)
    expect(view.container.querySelector('.import-footer [role="alert"]')?.textContent).toContain('no rejected rows')
    await act(async () => view.button('New account').click())
    await act(async () => view.button('Add 1 holding').click())
    expect(state.commitImport).toHaveBeenCalledExactlyOnceWith(parsed, expect.objectContaining({ operation: 'add', complete: false, statementDate: null }))
  })

  it('previews an exact 10 to 8 share replacement, including removed holdings and resulting totals', async () => {
    const current = account()
    current.positions.push(normalizePosition({ id: 'sold', ticker: 'SOLD', name: 'Sold holding', type: 'stock', currency: 'INR', quantity: 2, buyPrice: 100, lastPrice: 120, invested: 200 }))
    state.folios = [current]
    state.liveQuotes = { [holding().instrumentKey!]: { price: 9999, at: Date.now(), source: 'yahoo' } }
    const parsed = preview()
    state.previewFile.mockResolvedValue(parsed)
    const onImported = vi.fn()
    const view = await renderImport(onImported)
    await view.upload()
    await act(async () => view.button('Update existing').click())
    await view.change('Statement date', '2020-10-02')
    expect(view.field('Account').value).toBe('account-one')
    // Changes are visible before they are confirmed.
    expect(view.button('Update account').disabled).toBe(true)
    expect(view.container.textContent).toContain('Quantity 10 → 8')
    expect(view.container.textContent).toContain('Removed · SOLD')
    expect(view.container.querySelector('.import-removals')?.textContent).toBe('1 holding will be removedSOLD')
    expect(view.container.querySelector('.import-footer')?.textContent).toContain('Remove the 1 holding not in it.')
    expect(view.container.querySelector('.statement-change-copy')?.textContent).toBe('What changes1 removed · 1 changed')
    expect(view.container.querySelector('.import-summary')?.textContent).toContain('holdings.csv')
    expect(view.container.querySelector('.import-summary')?.textContent).toContain('₹800')
    expect(view.container.querySelector('.import-result')?.textContent).toBe('Portfolio after import₹1,0401 holding')
    await act(async () => view.field(CONFIRMATION).click())
    expect(state.folios[0].positions[0].quantity).toBe(10)
    await act(async () => view.button('Update account').click())
    expect(state.commitImport).toHaveBeenCalledExactlyOnceWith(parsed, expect.objectContaining({ operation: 'replace', accountId: 'account-one', statementDate: '2020-10-02', complete: true, expectedStatementId: 'statement-one' }))
    expect(onImported).toHaveBeenCalledOnce()
    await vi.waitFor(async () => {
      await act(async () => {})
      expect(view.container.querySelector('.import-review')).toBeNull()
    })
  })

  it.each(['false', 'throw'])('retains the review and callback when persistence returns %s', async (failure) => {
    state.previewFile.mockResolvedValue(preview())
    if (failure === 'false') state.commitImport.mockResolvedValue(false)
    else state.commitImport.mockRejectedValue(new Error('Browser storage is full.'))
    const onImported = vi.fn()
    const view = await renderImport(onImported)
    await view.upload()
    await act(async () => view.button('Add 1 holding').click())
    expect(view.container.querySelector('.import-review')).not.toBeNull()
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(failure === 'false' ? 'could not be saved' : 'storage is full')
    expect(onImported).not.toHaveBeenCalled()
  })

  it('does not report a fund matched earlier as removed when its account is updated', async () => {
    const fund = (quantity: number): Position => normalizePosition({ id: 'fund', ticker: 'Example Fund', name: 'Example Fund', type: 'mutual-fund', currency: 'INR', quantity, buyPrice: 100, lastPrice: 120, invested: quantity * 100 })
    state.folios = [{ ...account(), positions: [{ ...fund(10), mfScheme: { code: 123456, name: 'Example Fund Direct Growth', source: 'confirmed' } }] }]
    state.previewFile.mockResolvedValue(preview({ positions: [fund(12)] }))
    const { container, upload, replace } = await renderImport()
    await upload()
    await replace()
    expect(container.textContent).not.toContain('will be removed')
    expect(container.textContent).not.toContain('not in it')
    expect(container.querySelector('.statement-changes')!.textContent).toContain('1 changed')
  })

  it('says when the total after import leaves out holdings without a price', async () => {
    state.folios = [{ ...account(), positions: [normalizePosition({ id: 'unpriced', ticker: 'UNPRICED', name: 'Unpriced', type: 'stock', currency: 'INR', quantity: 1, buyPrice: 100, lastPrice: null, invested: 100 })] }]
    state.previewFile.mockResolvedValue(preview())
    const { container, upload } = await renderImport()
    await upload()
    expect(container.querySelector('.import-result')!.textContent).toContain('2 holdings1 holding without a price not included')
  })

  it('keeps saying which file could not be read while the review is edited', async () => {
    state.previewFile.mockResolvedValueOnce(preview()).mockRejectedValueOnce(new Error('No holdings found.'))
    const { container, upload, change, button } = await renderImport()
    await upload([new File(['a'], 'a.csv'), new File(['b'], 'b.csv')])
    await change('Statement date', '2020-10-02')
    expect(container.textContent).toContain('b.csv: No holdings found.')
    await act(async () => button('Back').click())
    expect(container.textContent).not.toContain('b.csv')
  })

  it('awaits one save and prevents repeated confirmation while saving', async () => {
    let finish!: (saved: boolean) => void
    state.commitImport.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve }))
    state.previewFile.mockResolvedValue(preview())
    const onImported = vi.fn()
    const view = await renderImport(onImported)
    await view.upload()
    const confirm = view.button('Add 1 holding')
    await act(async () => { confirm.click(); confirm.click() })
    expect(state.commitImport).toHaveBeenCalledOnce()
    expect(view.button('Saving…').disabled).toBe(true)
    expect(onImported).not.toHaveBeenCalled()
    await act(async () => finish(true))
    expect(onImported).toHaveBeenCalledOnce()
  })

  it('requires explicit latest-statement acknowledgement for missing dates and blocks older or stale targets', async () => {
    state.folios = [account()]
    state.previewFile.mockResolvedValue(preview())
    const view = await renderImport()
    await view.upload()
    await act(async () => view.button('Update existing').click())
    expect(view.button('Update account').disabled).toBe(true)
    await act(async () => view.field(CONFIRMATION).click())
    expect(view.button('Update account').disabled).toBe(false)
    await view.change('Statement date', '2020-09-30')
    expect(view.button('Update account').disabled).toBe(true)
    expect(view.container.textContent).toContain('older than')
    await view.change('Statement date', '2020-10-02')
    expect(view.button('Update account').disabled).toBe(false)
    state.folios = [{ ...account(), statement: { ...account().statement!, id: 'changed-statement' } }]
    await act(async () => view.root.render(<ImportView />))
    expect(view.button('Update account').disabled).toBe(true)
    expect(view.container.textContent).toContain('changed after the preview')
    expect(state.commitImport).not.toHaveBeenCalled()
  })

  it('saves multiple new accounts as one batch and offers no multiple-file replacement', async () => {
    const parsed = [preview({ id: 'one', fileName: 'one.csv', positions: [holding(8, 130), { ...holding(2, 130), id: 'repeat' }] }), preview({ id: 'two', fileName: 'two.csv' })]
    state.folios = [account()]
    state.previewFile.mockResolvedValueOnce(parsed[0]).mockResolvedValueOnce(parsed[1])
    const view = await renderImport()
    await view.upload([new File(['Ticker'], 'one.csv'), new File(['Ticker'], 'two.csv')])
    expect(view.container.textContent).toContain('This date applies to every file')
    expect(view.button('Update existing')).toBeUndefined()
    // Repeated rows in a file count once.
    expect(view.container.querySelector('[aria-label="Accounts to add"]')?.textContent).toBe('one.csv1 holdingtwo.csv1 holding')
    await view.change('Statement date', '2020-10-02')
    await act(async () => view.button('Add 2 accounts').click())
    expect(state.commitImports).toHaveBeenCalledExactlyOnceWith(parsed, expect.objectContaining({ operation: 'add', statementDate: '2020-10-02', accountAlias: undefined }))
    expect(state.commitImport).not.toHaveBeenCalled()
  })

  it('masks financial values and cancels without saving', async () => {
    state.folios = [account()]
    state.settings.hideValues = true
    state.liveQuotes = { [holding().instrumentKey!]: { price: 9999, at: Date.now(), source: 'yahoo' } }
    state.previewFile.mockResolvedValue(preview())
    const view = await renderImport()
    await view.upload()
    await view.replace()
    expect(view.container.textContent).toContain(PRIVATE_VALUE_MASK)
    expect(view.container.textContent).not.toContain('Quantity 10')
    expect(view.container.textContent).not.toContain('₹1,040')
    expect(view.container.textContent).not.toContain('Market data paused')
    expect(view.container.textContent).not.toContain('Imported prices cannot be dated reliably')
    await act(async () => view.button('Back').click())
    expect(view.container.querySelector('.import-review')).toBeNull()
    expect(state.commitImport).not.toHaveBeenCalled()
    expect(state.commitImports).not.toHaveBeenCalled()
    expect(state.folios[0].positions[0].quantity).toBe(10)
  })
})
