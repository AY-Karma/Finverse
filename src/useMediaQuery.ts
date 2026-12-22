import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false)
  useEffect(() => {
    const list = window.matchMedia?.(query)
    if (!list) return
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener?.('change', update)
    return () => list.removeEventListener?.('change', update)
  }, [query])
  return matches
}

/**
 * Which of two layouts to render when CSS shows one of them at this breakpoint. Both are rendered where the
 * width cannot be known: without matchMedia, and on paper, whose width differs from the screen's.
 */
export function useResponsiveLayout(narrowQuery: string): { narrow: boolean; wide: boolean } {
  const narrow = useMediaQuery(narrowQuery)
  const [both, setBoth] = useState(() => typeof window.matchMedia !== 'function')
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const print = () => flushSync(() => setBoth(true))
    const screen = () => setBoth(false)
    window.addEventListener('beforeprint', print)
    window.addEventListener('afterprint', screen)
    return () => {
      window.removeEventListener('beforeprint', print)
      window.removeEventListener('afterprint', screen)
    }
  }, [])
  return { narrow: narrow || both, wide: !narrow || both }
}
