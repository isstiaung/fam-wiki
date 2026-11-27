import type { ImportPerson } from './plan'

/**
 * Person fields as values that compare reliably, shared by the spreadsheet
 * re-import (what changed since the last import) and Tell the wiki (what to
 * put back on undo).
 */

/** A field's value in a form that compares reliably (no array ids, no missing-vs-null). */
export function comparable(field: string, value: unknown): unknown {
  if (field === 'nicknames') return ((value as { name: string }[] | null) ?? []).map((n) => n.name)
  if (field === 'birth' || field === 'death') {
    const d = value as { value?: string | null; precision?: string | null; circa?: boolean | null } | null
    return d?.value ? { value: d.value, precision: d.precision ?? 'year', circa: Boolean(d.circa) } : null
  }
  return value ?? null
}

/** Back into what Payload takes. */
export function storable(field: string, value: unknown): unknown {
  if (field === 'nicknames') return ((value as string[] | null) ?? []).map((name) => ({ name }))
  if ((field === 'birth' || field === 'death') && value === null) return { value: null, precision: null, circa: false }
  return value
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The person fields a sheet (or GEDCOM file) sets, in the order the preview lists them. */
export const IMPORT_FIELDS = [
  'givenName',
  'familyName',
  'displayName',
  'nicknames',
  'gender',
  'birth',
  'death',
  'birthOrder',
  'isLiving',
  'isPlaceholder',
  'nativePlace',
  'currentLocation',
  'phone',
  'email',
  'occupation',
  'education',
  'nakshatram',
  'rasi',
] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]

/** One person's importable fields, each in comparable form. */
export type Values = Partial<Record<ImportField, unknown>>

/**
 * `comparable`, plus what a sheet can't tell apart: an empty cell and a
 * missing value, a blank "living" (the wiki's default) and yes.
 */
export function importable(field: ImportField, value: unknown): unknown {
  const v = comparable(field, typeof value === 'string' ? value.trim() : value)
  if (v === '') return null
  if (field === 'isLiving') return v !== false
  if (field === 'isPlaceholder') return v === true
  if (field === 'nicknames') return (v as string[]).map((n) => n.trim()).filter(Boolean)
  return v
}

/** A wiki person's importable fields. */
export function wikiValues(doc: Record<string, unknown>): Values {
  return Object.fromEntries(IMPORT_FIELDS.map((f) => [f, importable(f, doc[f])]))
}

/**
 * What a sheet row says, as the wiki would store it. A blank display name
 * means "given name + family name", which is what the wiki fills in.
 */
export function sheetValues(p: ImportPerson): Values {
  const displayName = p.displayName || [p.givenName, p.familyName].filter(Boolean).join(' ')
  const raw: Record<ImportField, unknown> = {
    givenName: p.givenName,
    familyName: p.familyName,
    displayName,
    nicknames: p.nicknames.map((name) => ({ name })),
    gender: p.gender,
    birth: p.birth,
    death: p.death,
    birthOrder: p.birthOrder,
    isLiving: p.isLiving,
    isPlaceholder: p.isPlaceholder,
    nativePlace: p.nativePlace,
    currentLocation: p.currentLocation,
    phone: p.phone,
    email: p.email,
    occupation: p.occupation,
    education: p.education,
    nakshatram: p.nakshatram,
    rasi: p.rasi,
  }
  return Object.fromEntries(IMPORT_FIELDS.map((f) => [f, importable(f, raw[f])]))
}
