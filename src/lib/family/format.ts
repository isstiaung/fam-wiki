import type { LibTranslator } from '@/lib/translator'
import type { FuzzyDate } from './types'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const

/** "12 Apr 1968", "Apr 1968", "1968", "1960s", with "c." when approximate. */
export function formatFuzzyDate(date: FuzzyDate | null | undefined, t: LibTranslator): string | undefined {
  if (!date) return undefined
  const [year, month, day] = date.value.split('-').map(Number)
  // Years go in as text: as numbers they'd be formatted "1,968".
  const y = String(year)
  let text: string
  switch (date.precision) {
    case 'decade':
      text = t('date.decade', { decade: String(year - (year % 10)) })
      break
    case 'month':
      text = month ? t('date.month', { month: t(`date.months.${MONTHS[month - 1]}`), year: y }) : y
      break
    case 'day':
      text = month && day ? t('date.day', { day: String(day), month: t(`date.months.${MONTHS[month - 1]}`), year: y }) : y
      break
    default:
      text = y
  }
  return date.circa ? t('date.circa', { date: text }) : text
}

/** "1928 – 2010", "b. 1990", or "1928 –" for someone no longer living without a known death date. */
export function formatLifespan(
  birth: FuzzyDate | null | undefined,
  death: FuzzyDate | null | undefined,
  isLiving: boolean,
  t: LibTranslator,
): string | undefined {
  const born = formatFuzzyDate(birth, t)
  const died = formatFuzzyDate(death, t)
  if (died) return born ? t('date.lifespan', { born, died }) : t('date.lifespanUnknownBirth', { died })
  if (!isLiving) return born ? t('date.lifespanUnknownDeath', { born }) : undefined
  return born ? t('date.born', { born }) : undefined
}
