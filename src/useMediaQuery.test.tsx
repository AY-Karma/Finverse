// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useResponsiveLayout } from './useMediaQuery'

let host: HTMLDivElement
let root: Root
function Layout() {
  const { narrow, wide } = useResponsiveLayout('(max-width: 768px)')
  return <>{wide && 'table'}{narrow && 'list'}</>
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

it('renders one layout, follows the width and prints both', () => {
  let notify = () => {}
  const list = { matches: true, addEventListener: (_type: string, listener: () => void) => { notify = listener }, removeEventListener() {} }
  vi.stubGlobal('matchMedia', () => list)
  act(() => root.render(<Layout />))
  expect(host.textContent).toBe('list')
  act(() => { list.matches = false; notify() })
  expect(host.textContent).toBe('table')
  act(() => { window.dispatchEvent(new Event('beforeprint')) })
  expect(host.textContent).toBe('tablelist')
  act(() => { window.dispatchEvent(new Event('afterprint')) })
  expect(host.textContent).toBe('table')
})

it('renders both when the browser cannot report its width', () => {
  vi.stubGlobal('matchMedia', undefined)
  act(() => root.render(<Layout />))
  expect(host.textContent).toBe('tablelist')
})
