import type { FuzzyDate } from '@/lib/family/types'

// GEDCOM dates ("12 APR 1968", "ABT 1950", "BET 1960 AND 1969") to and from
// the wiki's fuzzy dates (day, month, year or decade, maybe approximate).

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** A fuzzy date as GEDCOM writes it. A decade becomes a BET…AND range. */
export function toGedcomDate(date: FuzzyDate | null | undefined): string | undefined {
  if (!date?.value) return undefined
  const [year, month, day] = date.value.split('-')
  if (date.precision === 'decade') {
    const start = Number(year) - (Number(year) % 10)
    return `BET ${start} AND ${start + 9}`
  }
  const parts =
    date.precision === 'day' && day && month
      ? [String(Number(day)), MONTHS[Number(month) - 1], year]
      : date.precision === 'month' && month
        ? [MONTHS[Number(month) - 1], year]
        : [year]
  return `${date.circa ? 'ABT ' : ''}${parts.join(' ')}`
}

const pad = (n: number) => String(n).padStart(2, '0')

/** One GEDCOM calendar date ("12 APR 1968", "APR 1968", "1968"); undefined if it isn't one. */
function exactDate(text: string): FuzzyDate | undefined {
  const tokens = text.trim().toUpperCase().replace(/^@#DGREGORIAN@\s*/, '').split(/\s+/)
  // A dual year ("1750/51") is Old Style/New Style; the first year will do.
  const year = /^(\d{3,4})(?:\/\d{2})?$/.exec(tokens.at(-1) ?? '')?.[1]
  if (!year) return undefined
  const value = year.padStart(4, '0')
  if (tokens.length === 1) return { value, precision: 'year', circa: false }
  const month = MONTHS.indexOf(tokens.at(-2)!) + 1
  if (!month) return undefined
  if (tokens.length === 2) return { value: `${value}-${pad(month)}`, precision: 'month', circa: false }
  const day = Number(tokens.at(-3))
  if (tokens.length === 3 && Number.isInteger(day) && day >= 1 && day <= 31) {
    return { value: `${value}-${pad(month)}-${pad(day)}`, precision: 'day', circa: false }
  }
  return undefined
}

export interface ReadDate {
  date: FuzzyDate | null
  /** The date had to be made vaguer (before/after, an uneven range, another calendar), or couldn't be read. */
  lossy?: boolean
}

/**
 * Read a GEDCOM date. ABT/CAL/EST become "approximate"; a BET…AND or
 * FROM…TO range covering a decade becomes that decade, any other range its
 * middle year, approximate; BEF/AFT a nearby year, approximate. Phrases in
 * brackets and dates in other calendars can't be kept exactly.
 */
export function fromGedcomDate(input: string | undefined): ReadDate {
  let text = (input ?? '').trim().toUpperCase()
  if (!text) return { date: null }
  // "INT 1950 (about the time of partition)": the interpreted date, minus the phrase.
  text = text.replace(/^INT\s+/, '').replace(/\(.*\)\s*$/, '').trim()
  if (!text) return { date: null, lossy: true }
  if (/@#D(JULIAN|HEBREW|FRENCH R|ROMAN|UNKNOWN)@/.test(text)) {
    const year = /(\d{3,4})\s*$/.exec(text)?.[1]
    return { date: year ? { value: year.padStart(4, '0'), precision: 'year', circa: true } : null, lossy: true }
  }

  const approx = /^(ABT|CAL|EST)\.?\s+(.*)$/.exec(text)
  if (approx) {
    const d = exactDate(approx[2])
    return d ? { date: { ...d, circa: true } } : { date: null, lossy: true }
  }

  const range = /^(?:BET|FROM)\s+(.+?)\s+(?:AND|TO)\s+(.+)$/.exec(text)
  if (range) {
    const a = exactDate(range[1])
    const b = exactDate(range[2])
    if (!a || !b) return { date: null, lossy: true }
    const from = Number(a.value.slice(0, 4))
    const to = Number(b.value.slice(0, 4))
    if (from % 10 === 0 && to === from + 9 && a.precision === 'year' && b.precision === 'year') {
      return { date: { value: String(from), precision: 'decade', circa: false } }
    }
    if (from === to && a.value === b.value) return { date: a }
    return { date: { value: String(Math.round((from + to) / 2)).padStart(4, '0'), precision: 'year', circa: true }, lossy: true }
  }

  const bound = /^(BEF|AFT|FROM|TO)\.?\s+(.*)$/.exec(text)
  if (bound) {
    const d = exactDate(bound[2])
    if (!d) return { date: null, lossy: true }
    const year = Number(d.value.slice(0, 4)) + (bound[1] === 'BEF' ? -1 : bound[1] === 'AFT' ? 1 : 0)
    return { date: { value: String(year).padStart(4, '0'), precision: 'year', circa: true }, lossy: true }
  }

  const d = exactDate(text)
  return d ? { date: d } : { date: null, lossy: true }
}
