import { describe, expect, it } from 'vitest'
import { parseParticipantFutures, positioningPeriod } from './periodPositioning'

const OI = `""Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Nov 27, 2026"",,,
Client Type,Future Index Long,Future Index Short,Future Stock Long
Client,100,200,5
DII,54691,43696,9
FII,36644,129516,9
TOTAL,300,300,30`

describe('period positioning', () => {
  it('reads FII and DII index-futures rows from the participant report', () => {
    expect(parseParticipantFutures(OI)).toEqual({ fii: { long: 36644, short: 129516 }, dii: { long: 54691, short: 43696 } })
    expect(parseParticipantFutures('Client Type,Future Index Long,Future Index Short\nFII,1,2')).toBeNull()
  })

  it('stops a period running through today at yesterday', () => {
    expect(positioningPeriod({ from: '2026-11-01', through: '2026-11-30' }, '2026-11-30')).toEqual({ from: '2026-11-01', through: '2026-11-29' })
    expect(positioningPeriod({ from: '2026-11-30', through: '2026-11-30' }, '2026-11-30')).toBeNull()
  })
})
