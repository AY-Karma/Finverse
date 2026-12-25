// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BENCHMARKS } from '../marketData'
import { ComparisonChart, shortIndexName, type ComparedDay } from './MarketComparisonSummary'
import { labelPlaces, TwoLineChart } from './TwoLineChart'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root
let container: HTMLDivElement
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

const day = (offset: number, portfolio: number, benchmark: number): ComparedDay => ({ ts: Date.UTC(2026, 0, 1 + offset), portfolio, benchmark })
const text = (selector: string) => container.querySelector(selector)!.textContent

it('draws both lines on one scale that includes the start', async () => {
  await act(async () => root.render(<ComparisonChart points={[day(0, 0, 0), day(1, 6, 2), day(2, -2, 5)]} benchmarkLabel="NIFTY 50" />))
  const [index, mine] = [...container.querySelectorAll('.versus-line')].map((line) => line.getAttribute('d'))
  expect(mine).toBe('M0.0,150.0 L500.0,0.0 L1000.0,200.0')
  expect(index).toBe('M0.0,150.0 L500.0,100.0 L1000.0,25.0')
  expect(container.querySelector<HTMLElement>('.versus-start')!.style.top).toBe('75%')
})

it('shows the chosen day in the names beside the lines, then the latest again', async () => {
  await act(async () => root.render(<ComparisonChart points={[day(0, 0, 0), day(1, 6, 2), day(2, 1, -.04)]} benchmarkLabel="NIFTY 50" />))
  expect([text('.versus-names'), text('.versus-days')]).toEqual(['You+1.0%NIFTY 500.0%', '1 Jan 20263 Jan 2026'])
  const plot = container.querySelector<HTMLElement>('.versus-plot')!
  await act(async () => { plot.focus(); plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
  expect([text('.versus-names'), text('.versus-days')]).toEqual(['You+6.0%NIFTY 50+2.0%', '2 Jan 2026'])
  await act(async () => plot.blur())
  expect(text('.versus-names')).toBe('You+1.0%NIFTY 500.0%')
})

it('keeps the two names apart and inside the chart, in the order of the lines', () => {
  for (const [mine, index] of [[.5, .5], [.5, .52], [.52, .5], [0, .01], [1, .99], [0, 1], [.2, .9]]) {
    const [a, b] = labelPlaces(mine, index)
    expect(Math.abs(a - b)).toBeGreaterThanOrEqual(.23 - 1e-9)
    expect(Math.min(a, b)).toBeGreaterThanOrEqual(.115 - 1e-9)
    expect(Math.max(a, b)).toBeLessThanOrEqual(.885 + 1e-9)
    if (mine !== index) expect(a < b).toBe(mine < index)
  }
})

it('has a short name for every index', () => {
  for (const { label } of BENCHMARKS) expect(shortIndexName(label).length).toBeLessThanOrEqual(9)
  expect(['NIFTY 50', 'NIFTY Midcap 50', 'BSE Sensex'].map(shortIndexName)).toEqual(['NIFTY 50', 'NIFTY', 'Sensex'])
})

it('draws one line without a second name, and says what comes before the first date', async () => {
  const points = [100, 120].map((main, index) => ({ ts: Date.UTC(2026, 0, 1 + index), main, other: 0 }))
  await act(async () => root.render(<TwoLineChart points={points} label="Value" names={['Value', null]} format={(value) => `₹${value}`} since="+20% since " />))
  // Zero is not part of the scale here, so the line uses the whole height.
  expect([...container.querySelectorAll('.versus-line')].map((line) => line.getAttribute('d'))).toEqual(['M0.0,200.0 L1000.0,0.0'])
  expect([text('.versus-names'), text('.versus-days')]).toEqual(['Value₹120', '+20% since 1 Jan 20262 Jan 2026'])
  expect(container.querySelector('.versus-start')).toBeNull()
})
