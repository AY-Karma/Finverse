// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarketMoodPayload, MoodComponent, MoodComponentId, MoodVisual } from '../marketMood'
import { resetMarketMoodCache } from '../useMarketMood'
import { MOOD_PLACEHOLDER } from '../launchScreen'
import { MarketMoodSection } from './MarketMood'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mood: MarketMoodPayload = {
  score: 38, band: 'fear', asOf: '2026-11-27', fetchedAt: '2026-11-28T12:00:00Z',
  vix: { value: 16.55, change: -0.29, asOf: '2026-11-27' },
  components: [
    {
      id: 'volatility', label: 'Volatility', score: 26, asOf: '2026-11-27', reading: 'India VIX 16.55 is higher than 74% of the past year\'s closes.',
      visual: { kind: 'line', points: [{ date: '2025-11-27', close: 12 }, { date: '2026-06-01', close: 20 }, { date: '2026-11-27', close: 16.55 }] },
    },
    {
      id: 'breadth', label: 'Breadth', score: 42, asOf: '2026-11-27', reading: '42% of NSE stocks that moved closed higher over the last 2 sessions.',
      visual: { kind: 'sessions', sessions: [{ date: '2026-11-26', advances: 300, declines: 700 }, { date: '2026-11-27', advances: 540, declines: 460 }] },
    },
    { id: 'fii-futures', label: 'FII positioning', score: null, asOf: null, reading: 'NSE participant open interest is unavailable.' },
  ],
}

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  resetMarketMoodCache()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const render = (node: ReactNode) => act(async () => { root.render(node) })

it('loads with the skeleton the saved launch screen holds', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  await render(<MarketMoodSection enabled />)
  expect(container.querySelector('section')!.innerHTML).toBe(MOOD_PLACEHOLDER)
})

const rows = () => [...container.querySelectorAll('.market-mood-row')]
const lines = () => rows().map((row) => row.querySelector('p')?.textContent)
const show = async (payload: MarketMoodPayload) => {
  resetMarketMoodCache()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(payload)))
  await act(async () => root.unmount())
  root = createRoot(container)
  await render(<MarketMoodSection enabled />)
}
const component = (id: MoodComponentId, score: number, visual?: MoodVisual): MoodComponent => ({ id, label: id, score, asOf: '2026-11-27', reading: 'Full reading.', visual })
const line = (close: number, average?: number): MoodVisual => ({ kind: 'line', points: [{ date: '2026-11-26', close: 100 }, { date: '2026-11-27', close }], average: average === undefined ? undefined : [100, average] })
const pair = (stocks: number, gold: number): MoodVisual => ({ kind: 'pair', dates: ['2026-10-30', '2026-11-27'], first: [0, stocks], second: [0, gold], firstLabel: 'NIFTY 50', secondLabel: 'Gold' })
const withComponents = (...components: MoodComponent[]): MarketMoodPayload => ({ ...mood, components })

describe('market mood', () => {
  it('shows the overall mood beside one plain row per signal', async () => {
    await show(mood)
    const section = container.querySelector('section')!
    expect(document.getElementById(section.getAttribute('aria-labelledby')!)?.textContent).toBe('Market mood')
    expect(container.querySelector('.market-mood-reading')?.textContent).toBe('38 Fear')
    expect(container.querySelector('.market-mood-sentence')?.textContent).toBe('Investors are cautious.')
    expect(container.querySelector('.market-mood-scale')?.getAttribute('aria-label')).toContain('Score 38 out of 100')
    expect(container.querySelector<HTMLElement>('.market-mood-scale i')?.style.left).toBe('38%')
    expect(container.querySelectorAll('.market-mood-band.is-current')).toHaveLength(1)
    expect(container.querySelector('.market-mood-band.is-current')?.classList.contains('market-mood--fear')).toBe(true)
    expect(container.querySelector('.market-mood-ends')?.textContent).toBe('FearGreed')

    expect(rows().map((row) => row.querySelector('h3')?.textContent)).toEqual(['Market swings', 'Rising stocks', 'FII position'])
    expect(lines()).toEqual(['Bumpier than usual', 'On average, 42% of stocks rose each day', 'No reading today'])
    expect(rows()[0].querySelector('.market-mood-chip')?.textContent).toBe('Fear')
    expect(rows()[0].querySelector('.sr-only')?.textContent).toBe('Fear, score 26 out of 100')
    expect(rows()[0].querySelector('.market-mood-spark svg path')).not.toBeNull()
    expect([...rows()[1].querySelectorAll('.market-mood-days > span')].map((day) => day.className)).toEqual(['is-down', 'is-up'])
    expect([...container.querySelectorAll('.market-mood-spark')].every((spark) => spark.getAttribute('aria-hidden') === 'true')).toBe(true)
  })

  it('leaves a missing signal without a chart, lean or score and says how many were used', async () => {
    await show(mood)
    const missing = rows()[2]
    expect(missing.classList.contains('is-missing')).toBe(true)
    expect(missing.querySelector('.market-mood-spark, .market-mood-chip, .sr-only')).toBeNull()
    expect(container.querySelector('.market-mood-note')?.textContent).toMatch(/^27 Nov · Based on 2 of 3 signals · Not a forecast$/)

    await show(withComponents(...mood.components.slice(0, 2)))
    expect(container.querySelector('.market-mood-note')?.textContent).toBe('27 Nov · Not a forecast')
  })

  it('says in plain words which way each signal points', async () => {
    await show(withComponents(
      component('volatility', 80, line(90)),
      component('momentum', 60, line(107.2, 100)),
      component('breadth', 71, { kind: 'sessions', sessions: [{ date: '2026-11-27', advances: 710, declines: 290 }] }),
      component('safe-haven', 70, pair(2.1, -3.6)),
      component('fii-futures', 78, { kind: 'split', long: 78, short: 22 }),
    ))
    expect(lines()).toEqual([
      'Calmer than usual', 'NIFTY 50 is 7.2% above its 6-month average', '71% of stocks rose on the latest day',
      'Stocks beat gold by 5.7% this past month', '78% long on index futures',
    ])
    expect(rows().map((row) => row.querySelector('.market-mood-chip')?.textContent)).toEqual(['Greed', 'Greed', 'Greed', 'Greed', 'Greed'])
    expect(rows()[0].querySelector('.sr-only')?.textContent).toBe('Extreme greed, score 80 out of 100')

    await show(withComponents(
      component('volatility', 6, line(140)),
      component('momentum', 9, line(99, 100)),
      component('safe-haven', 14, pair(-5.2, 4.1)),
      component('fii-futures', 28, { kind: 'split', long: 28, short: 72 }),
    ))
    expect(lines()).toEqual([
      'Bumpier than usual', 'NIFTY 50 is 1% below its 6-month average', 'Gold beat stocks by 9.3% this past month', '72% short on index futures',
    ])
    expect(rows().map((row) => row.querySelector('.market-mood-chip')?.textContent)).toEqual(['Fear', 'Fear', 'Fear', 'Fear'])
    expect(rows()[0].querySelector('.sr-only')?.textContent).toBe('Extreme fear, score 6 out of 100')

    await show(withComponents(component('fii-futures', 50, { kind: 'split', long: 50, short: 50 })))
    expect(lines()).toEqual(['Evenly long and short on index futures'])
  })

  it('claims no direction when a gap rounds to nothing', async () => {
    await show(withComponents(
      component('volatility', 50, line(100)), component('momentum', 50, line(99.99, 100)), component('safe-haven', 50, pair(1.02, 1)),
    ))
    expect(lines()).toEqual(['About normal', 'NIFTY 50 is at its 6-month average', 'Stocks and gold are level this past month'])
    expect(rows().map((row) => row.querySelector('.market-mood-chip')?.textContent)).toEqual(['Neutral', 'Neutral', 'Neutral'])
  })

  it.each([
    [12, 'extreme-fear', 'Investors are very cautious.'], [50, 'neutral', 'Investors feel balanced.'],
    [88, 'extreme-greed', 'Investors are very confident.'],
  ] as const)('sums up a score of %i', async (score, band, sentence) => {
    await show({ ...mood, score, band })
    expect(container.querySelector('.market-mood-sentence')?.textContent).toBe(sentence)
  })

  it('offers a retry when the reading is unavailable and requests nothing while market data is paused', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(Response.json(mood))
    vi.stubGlobal('fetch', fetch)
    await render(<MarketMoodSection enabled />)
    expect(container.querySelector('.market-mood-empty')?.textContent).toContain('Market mood is unavailable right now.')
    await act(async () => container.querySelector<HTMLButtonElement>('.market-mood-empty button')!.click())
    expect(container.querySelector('.market-mood-reading strong')?.textContent).toBe('38')

    resetMarketMoodCache()
    fetch.mockClear()
    await render(<MarketMoodSection enabled={false} />)
    expect(fetch).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Market data is paused')
    expect(container.querySelector('.market-mood-layout')).toBeNull()
  })
})
