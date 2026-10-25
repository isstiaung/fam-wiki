import type { GroupField } from 'payload'

const PARTIAL_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/

/** A date we may only partly know: "1968", "1968-04", "1968-04-12", a decade, or "circa". */
export function fuzzyDateField(
  name: string,
  label: string,
  admin?: GroupField['admin'],
): GroupField {
  return {
    name,
    label,
    admin,
    type: 'group',
    fields: [
      {
        type: 'row',
        fields: [
          {
            name: 'value',
            type: 'text',
            label: 'Date',
            admin: { placeholder: '1968, 1968-04 or 1968-04-12', width: '40%' },
            validate: (value: string | null | undefined) =>
              !value || PARTIAL_DATE.test(value) || 'Use YYYY, YYYY-MM or YYYY-MM-DD',
          },
          {
            name: 'precision',
            type: 'select',
            defaultValue: 'year',
            admin: { width: '30%' },
            options: [
              { label: 'Exact day', value: 'day' },
              { label: 'Month', value: 'month' },
              { label: 'Year', value: 'year' },
              { label: 'Decade', value: 'decade' },
            ],
          },
          {
            name: 'circa',
            type: 'checkbox',
            label: 'Approximate',
            admin: { width: '30%' },
          },
        ],
      },
    ],
  }
}
