import type { FuzzyDate } from './types'

const CIRCA_YEARS = 2

/**
 * Reads what a person typed: "1968", "1968-04", "1968-04-12", "1960s",
 * optionally prefixed with "c.", "circa", "about" or "~". Returns null for
 * empty input and 'invalid' for anything else.
 */
export function parseFuzzyDateInput(
  input: string | null | undefined,
  circa = false,
): FuzzyDate | null | 'invalid' {
  let text = (input ?? '').trim().toLowerCase()
  if (!text) return null

  // Longest words first, so "circa" isn't read as "c" + "irca".
  const approx = /^(circa|about|around|ca\.?|c\.?|~)\s*/.exec(text)
  if (approx) {
    circa = true
    text = text.slice(approx[0].length)
  }

  const decade = /^(\d{3}0)'?s$/.exec(text)
  if (decade) return { value: decade[1], precision: 'decade', circa }

  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(text)
  if (!match) return 'invalid'
  const [, , month, day] = match
  if (month && (Number(month) < 1 || Number(month) > 12)) return 'invalid'
  if (day && (Number(day) < 1 || Number(day) > 31)) return 'invalid'
  return { value: text, precision: day ? 'day' : month ? 'month' : 'year', circa }
}

/** The earliest and latest possible day for a fuzzy date, as yyyymmdd numbers. */
export function dateRange(date: FuzzyDate): [number, number] | null {
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(date.value)
  if (!match) return null

  const year = Number(match[1])
  const month = match[2] ? Number(match[2]) : undefined
  const day = match[3] ? Number(match[3]) : undefined

  let start: number
  let end: number
  switch (date.precision) {
    case 'decade': {
      const decade = year - (year % 10)
      start = decade * 10000 + 101
      end = (decade + 9) * 10000 + 1231
      break
    }
    case 'year':
      start = year * 10000 + 101
      end = year * 10000 + 1231
      break
    case 'month':
      if (!month) return null
      start = year * 10000 + month * 100 + 1
      end = year * 10000 + month * 100 + 31
      break
    case 'day':
      if (!month || !day) return null
      start = end = year * 10000 + month * 100 + day
      break
  }

  if (date.circa) {
    start -= CIRCA_YEARS * 10000
    end += CIRCA_YEARS * 10000
  }
  return [start, end]
}

/**
 * -1 if `a` is certainly earlier than `b`, 1 if certainly later,
 * undefined when either is missing or the possible ranges overlap.
 */
export function compareFuzzyDates(
  a?: FuzzyDate | null,
  b?: FuzzyDate | null,
): -1 | 1 | undefined {
  if (!a || !b) return undefined
  const ra = dateRange(a)
  const rb = dateRange(b)
  if (!ra || !rb) return undefined
  if (ra[1] < rb[0]) return -1
  if (rb[1] < ra[0]) return 1
  return undefined
}
