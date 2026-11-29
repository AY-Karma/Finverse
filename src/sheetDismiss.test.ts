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

  it('leaves a dialog open when its owner handles cancel itself', () => {
    const dialog = document.createElement('dialog')
    dialog.close = vi.fn()
    Object.defineProperty(dialog, 'open', { value: true })
    dialog.addEventListener('cancel', (event) => event.preventDefault())
    closeSheet(dialog)
    expect(dialog.close).not.toHaveBeenCalled()
  })

  it('collapses the details element that owns a panel sheet', () => {
    const details = document.createElement('details')
    details.open = true
    const panel = document.createElement('div')
    details.append(panel)
    closeSheet(panel)
    expect(details.open).toBe(false)
  })
})
