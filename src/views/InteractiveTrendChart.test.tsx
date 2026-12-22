import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InteractiveTrendChart, signedGapPaths } from './InteractiveTrendChart'

describe('interactive trend chart', () => {
  it('closes each area segment under its own line instead of drawing diagonal fills across gaps', () => {
    const markup = renderToStaticMarkup(<InteractiveTrendChart
      rows={[{ at: 1, close: 30 }, { at: 2, close: 35 }, { at: 3 }, { at: 4, close: 32 }, { at: 5, close: 36 }]}
      lines={[{ key: 'close', label: 'Close', color: '#5e6ad2' }]}
      valueFormatter={String} yAxisLabel="Price" appearance="price"
    />)
    const line = markup.match(/<path d="([^"]+)" class="interactive-trend-line"/)![1]
    const area = markup.match(/<path d="([^"]+)"[^>]*class="interactive-trend-area"/)![1]
    const lineSegments = line.match(/M[^M]+/g)!
    const areaSegments = area.match(/M[^Z]+Z/g)!
    expect(areaSegments).toHaveLength(lineSegments.length)
    for (const [index, segment] of lineSegments.entries()) {
      const coordinates = [...segment.matchAll(/[ML]([\d.]+),[\d.]+/g)].map((match) => match[1])
      expect(areaSegments[index]).toBe(`${segment.trim()} L${coordinates[coordinates.length - 1]},292.0 L${coordinates[0]},292.0 Z`)
    }
  })

  it('connects only opted-in series across missing observations without extending their endpoints', () => {
    const start = Date.parse('2026-09-01T00:00:00Z')
    const markup = renderToStaticMarkup(<InteractiveTrendChart
      rows={[
        { at: start, portfolio: 0 },
        { at: start + 86_400_000, portfolio: 1, benchmark: 0 },
        { at: start + 2 * 86_400_000 },
        { at: start + 3 * 86_400_000, portfolio: 3, benchmark: 2 },
        { at: start + 4 * 86_400_000, portfolio: 4 },
      ]}
      lines={[{ key: 'portfolio', label: 'Portfolio', color: '#828fff' }, { key: 'benchmark', label: 'Benchmark', color: '#e4b35b', connectGaps: true }]}
      valueFormatter={(value) => `${value}%`}
      yAxisLabel="Return (%)"
      appearance="insight"
    />)
    const portfolioPath = markup.match(/<path d="([^"]+)" class="interactive-trend-line" stroke="#828fff"/)?.[1]
    const benchmarkPath = markup.match(/<path d="([^"]+)" class="interactive-trend-line" stroke="#e4b35b"/)?.[1]
    expect(portfolioPath?.match(/M/g)).toHaveLength(2)
    expect(benchmarkPath?.match(/M/g)).toHaveLength(1)
    expect(benchmarkPath?.match(/L/g)).toHaveLength(1)
  })

  it('splits the gap between two lines where they cross, coloured by which one is higher', () => {
    const { gain, loss } = signedGapPaths([{ x: 0, first: 10, second: 10 }, { x: 10, first: 0, second: 10 }, { x: 20, first: 10, second: 0 }, { x: 30, first: 5, second: 5 }])
    expect(gain).toBe('M0.0,10.0 L10.0,0.0 L15.0,5.0 L15.0,5.0 L10.0,10.0 L0.0,10.0 Z')
    expect(loss).toBe('M15.0,5.0 L20.0,10.0 L30.0,5.0 L30.0,5.0 L20.0,0.0 L15.0,5.0 Z')
    expect(signedGapPaths([{ x: 0, first: 4, second: 4 }, { x: 10, first: 6, second: 6 }])).toEqual({ gain: '', loss: '' })
  })

  it('shades the gap and tags the latest values only when asked', () => {
    const chart = (options: { shadeGap?: boolean; endTags?: boolean }) => renderToStaticMarkup(<InteractiveTrendChart
      rows={[{ at: 1, mine: 0, index: 0 }, { at: 2, mine: 7.2, index: 7 }]}
      lines={[{ key: 'mine', label: 'Mine', color: 'blue' }, { key: 'index', label: 'Index', color: 'gold' }]}
      valueFormatter={(value) => `${value}%`} yAxisLabel="Return (%)" appearance="insight" {...options}
    />)
    expect(chart({})).not.toMatch(/interactive-trend-tag|interactive-trend-gap/)
    const markup = chart({ shadeGap: true, endTags: true })
    expect(markup).toContain('interactive-trend-gap--gain')
    const tags = [...markup.matchAll(/interactive-trend-tag" aria-hidden="true"><rect x="[^"]+" y="([^"]+)"[^>]*fill="(\w+)"><\/rect><text[^>]*>([^<]+)</g)]
    expect(tags.map(([, , color, text]) => [color, text])).toEqual([['blue', '7.2%'], ['gold', '7%']])
    expect(Number(tags[1][1]) - Number(tags[0][1])).toBeCloseTo(24)
  })
  it('tags both lines on the last day they share when one runs on longer', () => {
    const markup = renderToStaticMarkup(<InteractiveTrendChart
      rows={[{ at: 1, mine: 0, index: 0 }, { at: 2, mine: -15.9, index: -2.3 }, { at: 3, mine: -15.8 }]}
      lines={[{ key: 'mine', label: 'Mine', color: 'blue' }, { key: 'index', label: 'Index', color: 'gold' }]}
      valueFormatter={(value) => `${value}%`} yAxisLabel="Return (%)" appearance="insight" endTags
    />)
    expect([...markup.matchAll(/interactive-trend-tag"[\s\S]*?<text[^>]*>([^<]+)</g)].map(([, text]) => text)).toEqual(['-2.3%', '-15.9%'])
  })
})
