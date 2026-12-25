import { useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react'

/**
 * A component whose code loads when it is first shown. React's lazy() can hold its placeholder for 300 ms after the
 * code has arrived; this shows the component as soon as it is there. A failed load is thrown, as lazy() does.
 */
export function lazyPanel<Props extends object>(load: () => Promise<ComponentType<Props>>, fallback: ReactNode) {
  let loaded: ComponentType<Props> | undefined
  return function LazyPanel(props: Props) {
    const [Panel, setPanel] = useState(() => loaded)
    const [failure, setFailure] = useState<{ error: unknown }>()
    useLayoutEffect(() => {
      if (Panel) return
      let active = true
      load().then((component) => { loaded = component; if (active) setPanel(() => component) }, (error: unknown) => { if (active) setFailure({ error }) })
      return () => { active = false }
    }, [Panel])
    if (failure) throw failure.error
    return Panel ? <Panel {...props} /> : fallback
  }
}
