import { describe, expect, it } from 'vitest'
import { classifyHeadline, type HeadlineTone } from './headlineTone'

describe('estimated headline tone', () => {
  it.each<[string, HeadlineTone]>([
    ['TCS shares surge despite weak earnings', 'positive'],
    ['Revenue rises but profits miss estimates', 'negative'],
    ['Losses narrow after interest costs fall', 'positive'],
    ['Inflation falls to a five-year low', 'positive'],
    ['Company cuts jobs as demand falls', 'negative'],
    ['Infosys, ITC top gainers and losers on Nifty', 'mixed'],
    ['Stocks turned multibaggers after crashing 40% last year', 'mixed'],
    ['Court dismisses fraud charges against company', 'positive'],
    ['TCS shares rise, Infosys shares fall', 'mixed'],
    ['Company does not expect profit to fall', 'unknown'],
    ['Company denies fraud allegations', 'unknown'],
    ['Shares could rise after the announcement', 'unknown'],
    ['Will stocks crash after the election?', 'unknown'],
  ])('%s → %s', (title, expected) => {
    expect(classifyHeadline(title).status).toBe(expected)
  })
})
