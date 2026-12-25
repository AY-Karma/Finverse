import { afterEach, describe, expect, it, vi } from 'vitest'
import { istDate, istLongDate, istShortDay, numberFormatter } from './formatters'

const zone = { timeZone: 'Asia/Kolkata' } as const
// Every day over three years, at a time that walks through the clock and across midnight in India.
const instants = Array.from({ length: 1_100 }, (_, day) => Date.UTC(2025, 0, 1) + day * 86_400_000 + (day * 37 % 1440) * 60_000)

describe('India dates on the first screen', () => {
  it.each([
    ['istDate', istDate, 'en-GB', { day: '2-digit', month: 'short', year: 'numeric' }],
    ['istLongDate', istLongDate, 'en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' }],
    ['istShortDay', istShortDay, 'en-GB', { weekday: 'short', day: '2-digit', month: 'short' }],
  ] as const)('%s writes what Intl writes', (_name, format, locale, options) => {
    const intl = new Intl.DateTimeFormat(locale, { ...options, ...zone })
    const plain = (text: string) => text.replace(/\u202f/g, ' ')
    expect(instants.map((at) => plain(format.format(at)))).toEqual(instants.map((at) => plain(intl.format(at))))
    expect(() => format.format(NaN)).toThrow(RangeError)
    expect(format.format(new Date(instants[7]))).toBe(format.format(instants[7]))
  })
})

describe('numbers written without Intl', () => {
  // Amounts a portfolio holds, exact halves, values that sit just off a half in binary, and the edges.
  const amounts = [0, -0, 0.5, 1.5, 2.5, 0.005, 1.005, 2.675, 0.045, 8.345, 0.995, 9.995, 99.995, 999.5, 999.995, 1000, 99_999.5, 1e5, 129_516, 1e7, 123_456_789.125, 1e15, 0.000001, 1e-7, 1e21, 1e22, NaN, Infinity]
  let seed = 7
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let index = 0; index < 2_000; index += 1) amounts.push(random() * 10 ** Math.floor(random() * 11 - 2), Math.round(random() * 1e9) / 10 ** Math.floor(random() * 6))
  const inr = { style: 'currency', currency: 'INR' } as const
  it.each<Intl.NumberFormatOptions>([
    { maximumFractionDigits: 0 }, { maximumFractionDigits: 1 }, { maximumFractionDigits: 2 }, { maximumFractionDigits: 6 },
    { minimumFractionDigits: 1, maximumFractionDigits: 1 }, { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' },
    { ...inr, maximumFractionDigits: 0 }, { ...inr, maximumFractionDigits: 2 }, { ...inr, minimumFractionDigits: 0, maximumFractionDigits: 2 },
    { ...inr, minimumFractionDigits: 2, maximumFractionDigits: 4 }, { ...inr, notation: 'compact', maximumFractionDigits: 2 },
    { style: 'currency', currency: 'USD', maximumFractionDigits: 2 },
  ])('%o matches Intl', (options) => {
    const intl = new Intl.NumberFormat('en-IN', options), ours = numberFormatter(options)
    const wrong = amounts.flatMap((amount) => [amount, -amount]).filter((amount) => ours.format(amount) !== intl.format(amount))
    expect(wrong.slice(0, 5).map((amount) => [amount, ours.format(amount), intl.format(amount)])).toEqual([])
  })
})

describe('times follow the device clock', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['h12', { hour: 'numeric' }],
    ['h23', { hour: '2-digit', hourCycle: 'h23' }],
  ] as const)('writes every time as an %s device does', async (hourCycle, hour) => {
    vi.resetModules()
    const resolved = Intl.DateTimeFormat.prototype.resolvedOptions
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...resolved.call(this), hourCycle }
    })
    const { dateFormatter, istClock, istMoment } = await import('./formatters')
    const plain = (text: string) => text.replace(/\u202f/g, ' ')
    const time = new Intl.DateTimeFormat('en-IN', { ...hour, minute: '2-digit', ...zone })
    const moment = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', ...hour, minute: '2-digit', ...zone })
    const shared = dateFormatter({ hour: 'numeric', minute: '2-digit', ...zone })
    for (const at of instants) {
      expect(istClock.format(at)).toBe(plain(time.format(at)))
      expect(istMoment.format(at)).toBe(plain(moment.format(at)))
      expect(plain(shared.format(at))).toBe(plain(time.format(at)))
    }
  })
})
