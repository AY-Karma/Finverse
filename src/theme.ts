import type { Density, Mode } from './types'

export const BLUE_ACCENT = {
  primary: '#3b82f6',
  primaryHover: '#60a5fa',
  primaryFocus: '#2f6cd8',
  spark: 'rgba(59, 130, 246, 0.14)',
}

/** Pure black mode uses a brighter blue so accents do not sink into the background. */
export const BLACK_BLUE_ACCENT = {
  primary: '#4d94ff',
  primaryHover: '#74afff',
  primaryFocus: '#3b82f6',
  spark: 'rgba(77, 148, 255, 0.2)',
}

const THEME_COLORS: Record<Mode, string> = { dark: '#000000', default: '#0d0d0c', light: '#f2f2ef' }

export const LIGHT_BLUE_ACCENT = {
  ...BLUE_ACCENT,
  primary: '#2563eb',
  primaryHover: '#1d4ed8',
  primaryFocus: '#1d4ed8',
}

/** The accent applyTheme sets, as CSS for a screen built into the page before it runs. */
export function accentStyles(): string {
  return ([['default', BLUE_ACCENT], ['dark', BLACK_BLUE_ACCENT], ['light', LIGHT_BLUE_ACCENT]] as const).map(([mode, accent]) =>
    `html[data-mode='${mode}']{--primary:${accent.primary};--primary-hover:${accent.primaryHover};--primary-focus:${accent.primaryFocus};--spark:${accent.spark}}`).join('')
}

let themeTransition: ViewTransition | undefined
let themeRequest = 0

export function applyTheme({ density, mode }: { density: Density; mode: Mode }): void {
  const root = document.documentElement
  const request = ++themeRequest
  themeTransition?.skipTransition()
  themeTransition = undefined
  delete root.dataset.themeTransition
  root.dataset.density = density
  const update = () => {
    if (request !== themeRequest) return
    const accent = mode === 'light' ? LIGHT_BLUE_ACCENT : mode === 'dark' ? BLACK_BLUE_ACCENT : BLUE_ACCENT
    root.style.setProperty('--primary', accent.primary)
    root.style.setProperty('--primary-hover', accent.primaryHover)
    root.style.setProperty('--primary-focus', accent.primaryFocus)
    root.style.setProperty('--spark', accent.spark)
    root.dataset.mode = mode
    const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (themeColorMeta) themeColorMeta.content = THEME_COLORS[mode]
  }
  const shouldAnimate = root.dataset.mode && root.dataset.mode !== mode
    && typeof document.startViewTransition === 'function'
    && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    && document.visibilityState !== 'hidden'
  if (!shouldAnimate) { update(); return }

  root.dataset.themeTransition = ''
  try {
    const transition = document.startViewTransition(update)
    themeTransition = transition
    const finish = () => {
      if (request !== themeRequest) return
      update()
      delete root.dataset.themeTransition
      themeTransition = undefined
    }
    void transition.finished.then(finish, finish)
  } catch {
    delete root.dataset.themeTransition
    update()
  }
}
