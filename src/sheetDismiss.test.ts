// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { closeSheet } from './sheetDismiss'

describe('closeSheet', () => {
  it('closes a dialog through its cancel event, like Escape', () => {
    const dialog = document.createElement('dialog')
    dialog.close = vi.fn()
    Object.defineProperty(dialog, 'open', { value: true })
    const onCancel = vi.fn()
    dialog.addEventListener('cancel', onCancel)
    closeSheet(dialog)
    expect(onCancel).toHaveBeenCalledOnce()
    expect(dialog.close).toHaveBeenCalledOnce()
  })

})
