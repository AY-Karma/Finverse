// @vitest-environment jsdom
import { act, Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lazyPanel } from './lazyPanel'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(() => { act(() => root.unmount()); container.remove() })

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>

it('shows the placeholder, then the panel with its props, and loads its code once', async () => {
  let arrive = (_panel: typeof Hello) => {}
  const load = vi.fn(() => new Promise<typeof Hello>((resolve) => { arrive = resolve }))
  const Panel = lazyPanel(load, <p>Opening…</p>)
  act(() => root.render(<Panel name="A" />))
  expect(container.textContent).toBe('Opening…')
  await act(async () => arrive(Hello))
  expect(container.textContent).toBe('Hello A')
  act(() => root.render(<Panel key="again" name="B" />))
  expect(container.textContent).toBe('Hello B')
  expect(load).toHaveBeenCalledTimes(1)
})

it('hands a failed load to the error boundary', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  class Boundary extends Component<{ children: ReactNode }, { message?: string }> {
    state: { message?: string } = {}
    static getDerivedStateFromError(error: Error) { return { message: error.message } }
    render() { return this.state.message ?? this.props.children }
  }
  const Panel = lazyPanel<object>(() => Promise.reject(new Error('gone')), null)
  await act(async () => root.render(<Boundary><Panel /></Boundary>))
  expect(container.textContent).toBe('gone')
})
