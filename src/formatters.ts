/** The parts of an Intl formatter the app uses. */
type NumberFormatter = { format: (value: number) => string }
type DateFormatter = Pick<Intl.DateTimeFormat, 'format'>

const numbers = new Map<string, NumberFormatter>()
const dates = new Map<string, DateFormatter>()

/**
 * Rupee amounts and plain numbers written without Intl, for the same reason as the India dates below: the first Intl
 * formatter in a visit loads the browser's language data while the first screen waits. Returns null for options it does
 * not cover, and its result is null for values it does not; Intl writes those. formatters.test.ts compares the two.
 */
function plainNumber({ style, currency, minimumFractionDigits, maximumFractionDigits, signDisplay, ...others }: Intl.NumberFormatOptions): ((value: number) => string | null) | null {
  const rupees = style === 'currency' && currency === 'INR'
  if ((style !== undefined && !rupees) || Object.keys(others).length || maximumFractionDigits === undefined || (signDisplay !== undefined && signDisplay !== 'exceptZero')) return null
  const least = Math.min(minimumFractionDigits ?? (rupees ? 2 : 0), maximumFractionDigits)
  return (value) => {
    // The shortest decimal that names the number is what Intl rounds, so 1.005 becomes 1.01 here too.
    const text = String(Math.abs(value))
    if (!/^\d+(\.\d+)?$/.test(text)) return null
    let [whole, fraction = ''] = text.split('.')
    if (fraction.length > maximumFractionDigits) {
      const up = fraction[maximumFractionDigits] >= '5' ? 1n : 0n
      const kept = String(BigInt(whole + fraction.slice(0, maximumFractionDigits)) + up).padStart(maximumFractionDigits + 1, '0')
      whole = kept.slice(0, kept.length - maximumFractionDigits)
      fraction = kept.slice(kept.length - maximumFractionDigits)
    }
    while (fraction.length > least && fraction.endsWith('0')) fraction = fraction.slice(0, -1)
    fraction = fraction.padEnd(least, '0')
    const negative = value < 0 || Object.is(value, -0)
    const zero = !/[1-9]/.test(whole + fraction)
    const sign = signDisplay ? zero ? '' : negative ? '-' : '+' : negative ? '-' : ''
    // Indian grouping: the last three digits, then pairs.
    const grouped = whole.length > 3 ? `${whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${whole.slice(-3)}` : whole
    return `${sign}${rupees ? '₹' : ''}${grouped}${fraction ? `.${fraction}` : ''}`
  }
}

const HOUR_CYCLE_KEY = 'finverse:hour-cycle:v1'
let hour24: boolean | undefined
/** Reads the device's 12 or 24-hour clock from the browser, and keeps it so the next visit starts without Intl. */
function readHourCycle(): boolean {
  // TypeScript's ES2020 library does not list hourCycle.
  const { hourCycle } = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions() as { hourCycle?: string }
  const is24 = hourCycle?.startsWith('h2') ?? false
  hour24 = is24
  try { localStorage.setItem(HOUR_CYCLE_KEY, is24 ? '24' : '12') } catch { /* storage unavailable */ }
  return is24
}
/** True when the device shows 15:30, false when it shows 3:30 pm. */
export function uses24Hour(): boolean {
  if (hour24 !== undefined) return hour24
  let saved: string | null = null
  try { saved = localStorage.getItem(HOUR_CYCLE_KEY) } catch { /* storage unavailable */ }
  return hour24 = saved ? saved === '24' : readHourCycle()
}

// A clock setting changed since the last visit is picked up once the app is idle.
const unbuilt: (() => unknown)[] = [readHourCycle]
/** Builds the next formatter that no screen has used yet; false when none is left. */
export function buildNextFormatter(): boolean {
  unbuilt.shift()?.()
  return unbuilt.length > 0
}

// Building an Intl formatter is slow on a phone and many are declared at module level, so each is built on its first
// use: opening the app pays only for the formats on the first screen, and the rest are built when it is idle (preloadViews.ts), before another screen needs them.
export function numberFormatter(options: Intl.NumberFormatOptions): NumberFormatter {
  const key = JSON.stringify(options)
  let formatter = numbers.get(key)
  if (!formatter) {
    let intl: Intl.NumberFormat | undefined
    const build = () => intl ??= new Intl.NumberFormat('en-IN', options)
    const plain = plainNumber(options)
    formatter = { format: (value: number) => plain?.(value) ?? build().format(value) }
    if (!plain) unbuilt.push(build)
    numbers.set(key, formatter)
  }
  return formatter
}

export function dateFormatter(options: Intl.DateTimeFormatOptions, locale = 'en-IN'): DateFormatter {
  const key = locale + JSON.stringify(options)
  let formatter = dates.get(key)
  if (!formatter) {
    let intl: Intl.DateTimeFormat | undefined
    let builtFor: boolean | undefined
    const build = () => {
      // Times follow the device's clock; a format that names its own hour cycle keeps it.
      const cycle = options.hour && !options.hourCycle ? uses24Hour() : undefined
      if (!intl || cycle !== builtFor) intl = new Intl.DateTimeFormat(locale, cycle ? { ...options, hourCycle: 'h23' } : options)
      builtFor = cycle
      return intl
    }
    formatter = { format: (date?: Date | number) => build().format(date) }
    unbuilt.push(build)
    dates.set(key, formatter)
  }
  return formatter
}

/** Whole number with Indian digit grouping, e.g. 1,29,516. */
export function formatWhole(value: number): string {
  return numberFormatter({ maximumFractionDigits: 0 }).format(value)
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const two = (value: number) => String(value).padStart(2, '0')

/**
 * India dates on the first screen, written without Intl: the first Intl date in a visit starts the browser's date
 * engine, which took about a tenth of the app's opening time. India keeps one offset all year, so the clock is
 * plain arithmetic. formatters.test.ts holds each one to exactly what Intl writes.
 */
function istFormatter(write: (at: Date) => string): DateFormatter {
  return { format: (date?: Date | number) => {
    const at = new Date(Number(date ?? Date.now()) + IST_OFFSET_MS)
    if (Number.isNaN(at.getTime())) throw new RangeError('Invalid time value')
    return write(at)
  } }
}
const dayMonth = (at: Date) => `${two(at.getUTCDate())} ${MONTHS[at.getUTCMonth()]}`

/** 24 Dec 2026 */
export const istDate = istFormatter((at) => `${dayMonth(at)} ${at.getUTCFullYear()}`)
/** Thursday, 24 Dec 2026 */
export const istLongDate = istFormatter((at) => `${WEEKDAYS[at.getUTCDay()]}, ${dayMonth(at)} ${at.getUTCFullYear()}`)
/** Thu 24 Dec */
export const istShortDay = istFormatter((at) => `${WEEKDAYS[at.getUTCDay()].slice(0, 3)} ${dayMonth(at)}`)
const clock = (at: Date) => uses24Hour()
  ? `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`
  : `${at.getUTCHours() % 12 || 12}:${two(at.getUTCMinutes())} ${at.getUTCHours() < 12 ? 'am' : 'pm'}`
/** 3:30 pm, or 15:30 on a 24-hour device */
export const istClock = istFormatter(clock)
/** 24 Dec, 3:30 pm, or 24 Dec, 15:30 on a 24-hour device */
export const istMoment = istFormatter((at) => `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}, ${clock(at)}`)
