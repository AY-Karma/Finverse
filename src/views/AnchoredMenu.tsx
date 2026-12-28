import { useEffect, type KeyboardEventHandler, type ReactNode, type RefObject } from 'react'

export function closeMenu(menu: HTMLDetailsElement | null, restoreFocus = false) {
  if (!menu?.open) return
  menu.open = false
  if (restoreFocus) menu.querySelector('summary')?.focus()
}

/** Opens the popover on the side with more room, and never taller than the screen above the phone tab bar. */
function fit(menu: HTMLDetailsElement | null, alignEnd: boolean) {
  const popover = menu?.open ? menu.querySelector<HTMLElement>('.benchmark-menu-popover') : null
  if (!menu || !popover) return
  const box = (popover.offsetParent ?? menu).getBoundingClientRect()
  const top = window.visualViewport?.offsetTop ?? 0
  const height = window.visualViewport?.height ?? window.innerHeight
  // The stylesheet sets this margin to the height of the tab bar.
  const tabBar = parseFloat(getComputedStyle(popover).scrollMarginBottom) || 0
  const below = Math.max(0, top + height - tabBar - box.bottom - 24)
  const above = Math.max(0, box.top - top - 24)
  const upwards = below < 240 && above > below
  if (alignEnd) {
    const width = Math.min(296, window.innerWidth - 48)
    popover.style.left = `${Math.min(Math.max(16, box.right - width), window.innerWidth - width - 16) - box.left}px`
  }
  popover.style.top = upwards ? 'auto' : 'calc(100% + 8px)'
  popover.style.bottom = upwards ? 'calc(100% + 8px)' : 'auto'
  popover.style.maxHeight = `${Math.min(420, upwards ? above : below)}px`
}

/** A `details` menu that stays on screen and closes on Escape, a press outside, or when focus leaves it. */
export function AnchoredMenu({ menu, className = '', alignEnd = false, onKeyDown, children }: {
  menu: RefObject<HTMLDetailsElement | null>
  className?: string
  alignEnd?: boolean
  onKeyDown?: KeyboardEventHandler<HTMLDetailsElement>
  children: ReactNode
}) {
  useEffect(() => {
    const place = () => fit(menu.current, alignEnd)
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) closeMenu(menu.current)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !menu.current?.open) return
      event.preventDefault()
      closeMenu(menu.current, true)
    }
    document.addEventListener('click', dismiss)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      document.removeEventListener('click', dismiss)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [menu, alignEnd])
  // Safari does not focus a pressed button but its nearest focusable parent. tabIndex keeps that inside the menu, so
  // onBlur does not close it before the click.
  return <details ref={menu} tabIndex={-1} className={`benchmark-menu ${className}`.trim()} onKeyDown={onKeyDown} onToggle={() => fit(menu.current, alignEnd)}
    onBlur={(event) => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) closeMenu(event.currentTarget) }}>
    {children}
  </details>
}
