import { useTranslations } from 'next-intl'
import React from 'react'

import { formatFuzzyDate } from '@/lib/family/format'
import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import type { FuzzyDate } from '@/lib/family/types'
import type { MergeField } from '@/lib/merge/plan'

const optionLabel = (options: { label: string; value: string }[], value: string) =>
  options.find((o) => o.value === value)?.label ?? value

/** One person's value for a field, as the comparison shows it. */
export function FieldValue({
  field,
  value,
  photos,
  name,
}: {
  field: MergeField
  value: unknown
  photos: Map<number, string>
  name: string
}) {
  const t = useTranslations('merge')
  const tLib = useTranslations('lib')
  if (value == null) return <span className="muted">{t('empty')}</span>
  switch (field) {
    case 'birth':
    case 'death':
      return <>{formatFuzzyDate(value as FuzzyDate, tLib)}</>
    case 'gender':
      return <>{t(`values.${value as 'male' | 'female' | 'unknown'}`)}</>
    case 'isLiving':
      return <>{t(value ? 'values.living' : 'values.notLiving')}</>
    case 'isPlaceholder':
      return <>{t(value ? 'values.placeholder' : 'values.notPlaceholder')}</>
    case 'nakshatram':
      return <>{optionLabel(NAKSHATRA_OPTIONS, String(value))}</>
    case 'rasi':
      return <>{optionLabel(RASI_OPTIONS, String(value))}</>
    case 'photo': {
      const url = photos.get(value as number)
      // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
      return url ? <img className="merge-photo" src={url} alt={t('values.photoOf', { name })} /> : <>#{String(value)}</>
    }
    default:
      return <>{String(value)}</>
  }
}
