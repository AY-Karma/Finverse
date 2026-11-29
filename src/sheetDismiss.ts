// On phones, dialogs and the notifications panel open as bottom sheets (design.css). Dragging a sheet down
// from the top of its content tracks the finger 1:1; on release it closes when dragged far or flicked fast.
const SHEET = '.mp-dialog[open], .portfolio-import-dialog[open], .nse-approval-dialog[open], .overview-notifications[open] > .overview-notification-panel'
const PHONE = '(max-width: 640px) and (pointer: coarse)'
const START_DISTANCE = 8
const DISMISS_FRACTION = 0.3
const DISMISS_VELOCITY = 0.5 // px per ms
const SETTLE = 'transform 0.3s cubic-bezier(0.32, 0.72, 0, 1)'

type Drag = { sheet: HTMLElement; startY: number; lastY: number; lastTime: number; velocity: number; offset: number; active: boolean }

function scrolledFromTop(target: Element, sheet: HTMLElement) {
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (element.scrollTop > 0) return true
    if (element === sheet) return false
  }
  return false
}

export function closeSheet(sheet: HTMLElement) {
  if (sheet instanceof HTMLDialogElement) {
    // Same path as Escape: components that own the dialog react to `cancel`.
    if (sheet.dispatchEvent(new Event('cancel', { cancelable: true })) && sheet.open) sheet.close()
    return
  }
  sheet.closest('details')?.removeAttribute('open')
}

export function installSheetDismiss(): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  let drag: Drag | null = null

  const onStart = (event: TouchEvent) => {
    drag = null
    if (event.touches.length !== 1 || !window.matchMedia(PHONE).matches) return
    const target = event.target instanceof Element ? event.target : null
    const sheet = target?.closest<HTMLElement>(SHEET)
    if (!target || !sheet || target.closest('input, textarea, select, [contenteditable="true"]') || scrolledFromTop(target, sheet)) return
    const y = event.touches[0].clientY
    drag = { sheet, startY: y, lastY: y, lastTime: event.timeStamp, velocity: 0, offset: 0, active: false }
  }

  const onMove = (event: TouchEvent) => {
    if (!drag) return
    const y = event.touches[0].clientY
    const distance = y - drag.startY
    if (!drag.active) {
      // Upward movement belongs to the sheet's own scrolling.
      if (distance < 0) { drag = null; return }
      if (distance < START_DISTANCE) return
      drag.active = true
      drag.sheet.style.transition = 'none'
    }
    drag.velocity = (y - drag.lastY) / Math.max(1, event.timeStamp - drag.lastTime)
    drag.lastY = y
    drag.lastTime = event.timeStamp
    drag.offset = Math.max(0, distance - START_DISTANCE)
    drag.sheet.style.transform = `translateY(${drag.offset}px)`
  }

  const onEnd = () => {
    const finished = drag
    drag = null
    if (!finished?.active) return
    const { sheet, offset, velocity } = finished
    sheet.style.transition = SETTLE
    if (offset > sheet.offsetHeight * DISMISS_FRACTION || velocity > DISMISS_VELOCITY) {
      sheet.style.transform = 'translateY(100%)'
      window.setTimeout(() => {
        closeSheet(sheet)
        // Clear the drag styles once the sheet's own exit has finished.
        window.setTimeout(() => { sheet.style.transform = ''; sheet.style.transition = '' }, 550)
      }, 300)
      return
    }
    sheet.style.transform = ''
    window.setTimeout(() => { sheet.style.transition = '' }, 300)
  }

  document.addEventListener('touchstart', onStart, { passive: true })
  document.addEventListener('touchmove', onMove, { passive: true })
  document.addEventListener('touchend', onEnd, { passive: true })
  document.addEventListener('touchcancel', onEnd, { passive: true })
  return () => {
    document.removeEventListener('touchstart', onStart)
    document.removeEventListener('touchmove', onMove)
    document.removeEventListener('touchend', onEnd)
    document.removeEventListener('touchcancel', onEnd)
  }
}
