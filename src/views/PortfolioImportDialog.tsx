import { useEffect, useRef } from 'react'
import { ImportView } from './ImportView'

interface PortfolioImportDialogProps {
  open: boolean
  accountId?: string
  onClose: () => void
}

export function PortfolioImportDialog({ open, accountId, onClose }: PortfolioImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      dialog.showModal()
      dialog.querySelector<HTMLButtonElement>('.btn-remove')?.focus()
    }
    if (!open && dialog.open) dialog.close()
  }, [open])

  const closeDialog = () => {
    onClose()
    window.requestAnimationFrame(() => returnFocusRef.current?.focus())
  }

  return (
    <dialog
      ref={dialogRef}
      className="portfolio-import-dialog"
      aria-labelledby="portfolio-import-title"
      onCancel={(event) => {
        // Cancelling the file picker also sends a cancel event up from its input.
        if (event.target === event.currentTarget) closeDialog()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeDialog()
      }}
    >
      <div className="portfolio-import-card">
        <ImportView key={accountId ?? 'add'} titleId="portfolio-import-title" targetAccountId={accountId} onClose={closeDialog} onImported={closeDialog} />
      </div>
    </dialog>
  )
}
