// Touch screens never show `title` text. On touch, a press-and-hold shows it for any element, and a tap shows it
// for text that is not itself a control, or for a disabled control that explains why it is unavailable.
const HOLD_MS = 500
const MOVE_TOLERANCE = 10
const VISIBLE_MS = 3500
const CONTROL = 'button, a[href], summary, input, select, textarea, label, [role="button"], [role="tab"], [role="option"], [role="switch"]'

function titleOf(element: Element) {
  return element.getAttribute('title')?.trim() ?? ''
}

// Plain text adds nothing when its title repeats what is already fully visible.
function addsInformation(element: Element) {
  const title = titleOf(element)
  if (!title) return false
  return title !== element.textContent?.trim() || element.scrollWidth > element.clientWidth
}

function showsOnTap(titled: Element, target: Element) {
  const control = target.closest(CONTROL)
  if (!control) return addsInformation(titled)
  return control.matches(':disabled, [aria-disabled="true"]')
}

export function installTouchTitles(): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  let tip: HTMLDivElement | null = null
  let hideTimer = 0
  let holdTimer = 0
  let press: { x: number; y: number; titled: Element } | null = null
  let swallowClick = false
  let removal: MutationObserver | null = null

  const hide = () => {
    window.clearTimeout(hideTimer)
    removal?.disconnect()
    removal = null
    tip?.remove()
    tip = null
  }

  const show = (titled: Element) => {
    hide()
    const text = titleOf(titled)
    if (!text || !titled.isConnected) return
    const host = titled.closest('dialog[open]') ?? document.body
    tip = document.createElement('div')
    tip.className = 'touch-tip'
    tip.setAttribute('role', 'status')
    tip.textContent = text
    host.append(tip)
    const anchor = titled.getBoundingClientRect()
    const size = tip.getBoundingClientRect()
    const above = anchor.top - size.height - 8 >= 8
    let top = above ? anchor.top - size.height - 8 : anchor.bottom + 8
    let left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - size.width / 2), window.innerWidth - size.width - 8)
    if (host !== document.body) {
      // Inside a dialog the tip is laid out against the dialog's own box.
      const box = host.getBoundingClientRect()
      top += host.scrollTop - box.top
      left -= box.left
      tip.style.position = 'absolute'
    }
    tip.style.top = `${top}px`
    tip.style.left = `${left}px`
    hideTimer = window.setTimeout(hide, VISIBLE_MS)
    // The same tap can replace what the label describes, such as a highlight moving on; the label goes with it.
    removal = new MutationObserver(() => { if (!titled.isConnected) hide() })
    removal.observe(document.body, { childList: true, subtree: true })
  }

  const onDown = (event: PointerEvent) => {
    swallowClick = false
    window.clearTimeout(holdTimer)
    hide()
    if (event.pointerType !== 'touch' || !window.matchMedia('(hover: none)').matches) return
    const titled = event.target instanceof Element ? event.target.closest('[title]') : null
    if (!titled || !titleOf(titled)) { press = null; return }
    press = { x: event.clientX, y: event.clientY, titled }
    holdTimer = window.setTimeout(() => {
      if (!press) return
      show(press.titled)
      swallowClick = true
      press = null
    }, HOLD_MS)
  }

  const onMove = (event: PointerEvent) => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > MOVE_TOLERANCE) {
      window.clearTimeout(holdTimer)
      press = null
    }
  }

  const onCancel = () => {
    window.clearTimeout(holdTimer)
    press = null
  }

  const onUp = (event: PointerEvent) => {
    window.clearTimeout(holdTimer)
    const tapped = press
    press = null
    if (tapped && event.target instanceof Element && showsOnTap(tapped.titled, event.target)) show(tapped.titled)
  }

  // A press-and-hold reads the label; it must not also activate the control.
  const onClick = (event: MouseEvent) => {
    if (!swallowClick) return
    swallowClick = false
    event.preventDefault()
    event.stopPropagation()
  }

  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('pointermove', onMove, true)
  document.addEventListener('pointerup', onUp, true)
  document.addEventListener('pointercancel', onCancel, true)
  document.addEventListener('click', onClick, true)
  window.addEventListener('scroll', hide, { capture: true, passive: true })
  return () => {
    hide()
    window.clearTimeout(holdTimer)
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('pointermove', onMove, true)
    document.removeEventListener('pointerup', onUp, true)
    document.removeEventListener('pointercancel', onCancel, true)
    document.removeEventListener('click', onClick, true)
    window.removeEventListener('scroll', hide, { capture: true })
  }
}
