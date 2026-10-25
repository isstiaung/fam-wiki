import type { FuzzyDate } from './types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "12 Apr 1968", "Apr 1968", "1968", "1960s", with "c." when approximate. */
export function formatFuzzyDate(date: FuzzyDate | null | undefined): string | undefined {
  if (!date) return undefined
  const [year, month, day] = date.value.split('-').map(Number)
  let text: string
  switch (date.precision) {
    case 'decade':
      text = `${year - (year % 10)}s`
      break
    case 'month':
      text = month ? `${MONTHS[month - 1]} ${year}` : String(year)
      break
    case 'day':
      text = month && day ? `${day} ${MONTHS[month - 1]} ${year}` : String(year)
      break
    default:
      text = String(year)
  }
  return date.circa ? `c. ${text}` : text
}

/** "1928 – 2010", "b. 1990", or "1928 –" for someone no longer living without a known death date. */
export function formatLifespan(
  birth: FuzzyDate | null | undefined,
  death: FuzzyDate | null | undefined,
  isLiving: boolean,
): string | undefined {
  const born = formatFuzzyDate(birth)
  const died = formatFuzzyDate(death)
  if (died) return `${born ?? '?'} – ${died}`
  if (!isLiving) return born ? `${born} –` : undefined
  return born ? `b. ${born}` : undefined
}
