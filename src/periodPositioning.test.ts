import { describe, expect, it } from 'vitest'
import { parseParticipantFutures, positioningPeriod, positioningTitle, splitPositioning } from './periodPositioning'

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

  it('splits the baseline session from the period and titles the change', () => {
    const session = (date: string, long: number) => ({ date, fii: { long, short: 100 - long }, dii: { long: 50, short: 50 } })
    const data = splitPositioning('2026-11-23', '2026-11-27', [session('2026-11-27', 30), session('2026-11-20', 45), session('2026-11-23', 40)],
      [{ date: '2026-11-20', close: 15 }, { date: '2026-11-27', close: 16 }])
    expect(data.baseline?.date).toBe('2026-11-20')
    expect(data.sessions.map((item) => item.date)).toEqual(['2026-11-23', '2026-11-27'])
    expect(positioningTitle(data)).toBe('FIIs leaned short as fear rose')
    expect(positioningTitle({ ...data, sessions: [session('2026-11-27', 45)], vix: [{ date: '2026-11-27', close: 15.1 }] })).toBe('FIIs held their bets as volatility held')
    expect(positioningTitle({ ...data, vix: [], vixBaseline: undefined })).toBe('FIIs leaned short')
  })

  it('stops a period running through today at yesterday', () => {
    expect(positioningPeriod({ from: '2026-11-01', through: '2026-11-30' }, '2026-11-30')).toEqual({ from: '2026-11-01', through: '2026-11-29' })
    expect(positioningPeriod({ from: '2026-11-30', through: '2026-11-30' }, '2026-11-30')).toBeNull()
  })
})
