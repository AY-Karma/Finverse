import { useEffect, useRef, useState } from 'react'

// Touch phones only: pulling down from the very top reveals a refresh indicator under the header.
// Past the threshold, release runs `onRefresh`; the visible refresh button stays the accessible path.
const PHONE = '(max-width: 768px) and (pointer: coarse)'
const THRESHOLD = 64
const REACH = 300

// Real things slow before they stop: the indicator follows less the further the finger pulls.
function rubberband(distance: number) {
  return (distance * REACH * 0.55) / (REACH + 0.55 * distance)
}

export function PullToRefresh({ onRefresh, disabled = false }: { onRefresh: () => unknown; disabled?: boolean }) {
  const indicator = useRef<HTMLDivElement>(null)
  const action = useRef({ onRefresh, disabled })
  const [busy, setBusy] = useState(false)

  useEffect(() => { action.current = { onRefresh, disabled } }, [onRefresh, disabled])

  useEffect(() => {
    const element = indicator.current
    if (!element || typeof window.matchMedia !== 'function') return
    let startY: number | null = null
    let pull = 0
    let refreshing = false

    const place = (distance: number) => {
      pull = distance
      element.style.transform = `translate(-50%, ${distance}px)`
      element.style.opacity = String(Math.min(1, distance / THRESHOLD))
      const icon = element.firstElementChild as SVGElement | null
      if (icon && !refreshing) icon.style.transform = `rotate(${distance * 4}deg)`
    }
    const settle = () => { element.style.transition = 'transform 0.3s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.3s ease' }

    const onStart = (event: TouchEvent) => {
      startY = null
      if (refreshing || event.touches.length !== 1 || window.scrollY > 0 || !window.matchMedia(PHONE).matches) return
      const target = event.target instanceof Element ? event.target : null
      if (!target || target.closest('dialog, details[open], .interactive-trend-chart, input, textarea, select')) return
      startY = event.touches[0].clientY
      element.style.transition = 'none'
    }
    const onMove = (event: TouchEvent) => {
      if (startY === null) return
      const distance = event.touches[0].clientY - startY
      place(distance > 0 && window.scrollY <= 0 ? rubberband(distance) : 0)
    }
    const onEnd = () => {
      if (startY === null) return
      startY = null
      settle()
      if (pull < THRESHOLD || action.current.disabled) { place(0); return }
      refreshing = true
      setBusy(true)
      place(THRESHOLD)
      void Promise.resolve().then(() => action.current.onRefresh()).catch(() => {}).finally(() => {
        refreshing = false
        setBusy(false)
        settle()
        place(0)
      })
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd, { passive: true })
    window.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [])

  return <div ref={indicator} className={`pull-refresh${busy ? ' pull-refresh--busy' : ''}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  </div>
}
