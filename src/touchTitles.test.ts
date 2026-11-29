// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installTouchTitles } from './touchTitles'

function touch(type: string, target: Element) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
  Object.defineProperty(event, 'pointerType', { value: 'touch' })
  target.dispatchEvent(event)
}

let uninstall: () => void
beforeEach(() => {
  vi.useFakeTimers()
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia
  uninstall = installTouchTitles()
})
afterEach(() => {
  uninstall()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const tip = () => document.querySelector('.touch-tip')?.textContent

describe('touch titles', () => {
  it('explains a disabled control on tap', () => {
    document.body.innerHTML = '<span title="Import a portfolio first"><button disabled>Refresh</button></span>'
    const button = document.querySelector('button')!
    touch('pointerdown', button)
    touch('pointerup', button)
    expect(tip()).toBe('Import a portfolio first')
  })

  it('lets an enabled control act on tap without a tip', () => {
    document.body.innerHTML = '<button title="Refresh latest market prices">Refresh</button>'
    const button = document.querySelector('button')!
    touch('pointerdown', button)
    touch('pointerup', button)
    expect(tip()).toBeUndefined()
  })

  it('shows plain text whose title adds information', () => {
    document.body.innerHTML = '<span title="Source: RBI">RBI</span><span title="Same">Same</span>'
    const [source, same] = document.querySelectorAll('span')
    touch('pointerdown', same)
    touch('pointerup', same)
    expect(tip()).toBeUndefined()
    touch('pointerdown', source)
    touch('pointerup', source)
    expect(tip()).toBe('Source: RBI')
  })

  it('reads a control label on press-and-hold without activating it', () => {
    document.body.innerHTML = '<button title="Dismiss headline">×</button>'
    const button = document.querySelector('button')!
    const onClick = vi.fn()
    button.addEventListener('click', onClick)
    touch('pointerdown', button)
    vi.advanceTimersByTime(500)
    touch('pointerup', button)
    button.click()
    expect(tip()).toBe('Dismiss headline')
    expect(onClick).not.toHaveBeenCalled()
  })
})
