import { formatFuzzyDate } from '@/lib/family/format'
import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import type { FuzzyDate } from '@/lib/family/types'
import type { LibTranslator } from '@/lib/translator'
import type { ImportDiff, LinkField } from './diff'
import type { ImportPlan } from './plan'
import type { ImportField } from './values'

/** What the check step shows: the diff in words, ready to render. */
export interface ImportPreview {
  /** No one from this sheet is in the wiki yet. */
  firstImport: boolean
  create: { key: string; name: string }[]
  update: {
    id: number
    name: string
    slug?: string | null
    changes: { field: ImportField; label: string; wiki: string; sheet: string; conflict?: boolean }[]
  }[]
  unchanged: number
  kept: { id: number; name: string; slug?: string | null; fields: { label: string; wiki: string; sheet: string }[] }[]
  skipped: { id: number; name: string; slug?: string | null; reason: string }[]
  missing: { id: number; name: string; slug?: string | null; key: string }[]
  parentLinks: string[]
  partnerships: string[]
  notes: string[]
  missingLinks: string[]
}

const optionLabel = (options: { label: string; value: string }[], value: string) =>
  options.find((o) => o.value === value)?.label ?? value

/** A field's value in words: "12 Apr 1968", "Living", "(empty)". */
export function formatValue(field: ImportField | LinkField, value: unknown, t: LibTranslator): string {
  if (value === null || value === undefined || (Array.isArray(value) && !value.length)) return t('import.empty')
  switch (field) {
    case 'birth':
    case 'death':
    case 'start':
    case 'end':
      return formatFuzzyDate(value as FuzzyDate, t) ?? t('import.empty')
    case 'nicknames':
      return (value as string[]).join(', ')
    case 'isLiving':
      return value ? t('import.living') : t('import.notLiving')
    case 'isPlaceholder':
      return value ? t('import.yes') : t('import.no')
    case 'gender':
      return t(`import.genders.${value as 'male'}`)
    case 'kind':
      return t(`import.kinds.${value as 'biological'}`)
    case 'endReason':
      return t(`import.endReasons.${value as 'death'}`)
    case 'nakshatram':
      return optionLabel(NAKSHATRA_OPTIONS, String(value))
    case 'rasi':
      return optionLabel(RASI_OPTIONS, String(value))
    default:
      return String(value)
  }
}

export function buildPreview(plan: ImportPlan, diff: ImportDiff, matched: number, t: LibTranslator): ImportPreview {
  const label = (field: ImportField | LinkField) => t(`import.fields.${field}`)
  const name = new Map(plan.people.map((p) => [p.key, p.displayName || [p.givenName, p.familyName].filter(Boolean).join(' ')]))
  const nameOf = (key: string) => name.get(key) ?? key
  return {
    firstImport: matched === 0,
    create: diff.create.map((p) => ({ key: p.key, name: nameOf(p.key) })),
    update: diff.update
      .filter((u) => u.changes.length)
      .map((u) => ({
        id: u.id,
        name: u.name,
        slug: u.slug,
        changes: u.changes.map((c) => ({
          field: c.field,
          label: label(c.field),
          wiki: formatValue(c.field, c.wiki, t),
          sheet: formatValue(c.field, c.sheet, t),
          conflict: c.conflict,
        })),
      })),
    unchanged: diff.unchanged,
    kept: diff.kept.map((k) => ({
      id: k.id,
      name: k.name,
      slug: k.slug,
      fields: k.fields.map((f) => ({ label: label(f.field), wiki: formatValue(f.field, f.wiki, t), sheet: formatValue(f.field, f.sheet, t) })),
    })),
    skipped: diff.skipped.map((s) => ({ id: s.id, name: s.name, slug: s.slug, reason: t(`import.skipped.${s.reason}`) })),
    missing: diff.missing,
    parentLinks: diff.parentLinks.map((l) =>
      t('import.linkAdded', { parent: nameOf(l.parentKey), child: nameOf(l.childKey), kind: formatValue('kind', l.kind, t) }),
    ),
    partnerships: diff.partnerships.map((m) => t('import.partnershipAdded', { a: nameOf(m.aKey), b: nameOf(m.bKey) })),
    notes: diff.notes.map((n) =>
      t(n.kind === 'parentLink' ? 'import.linkDiffers' : 'import.partnershipDiffers', {
        a: n.a,
        b: n.b,
        field: label(n.field),
        wiki: formatValue(n.field, n.wiki, t),
        sheet: formatValue(n.field, n.sheet, t),
      }),
    ),
    missingLinks: diff.missingLinks.map((m) =>
      t(m.kind === 'parentLink' ? 'import.linkNotInSheet' : 'import.partnershipNotInSheet', { a: m.a, b: m.b }),
    ),
  }
}
