import { buildGraph, isAncestor } from '@/lib/family/graph'
import type { FuzzyDate, ParentKind, PartnershipEnd } from '@/lib/family/types'
import type { LibTranslator } from '@/lib/translator'
import { assumedLiving, COLUMN_OF, type ImportPerson, type ImportPlan } from './plan'
import { comparable, IMPORT_FIELDS, same, sheetValues, type ImportField, type Values } from './values'

/**
 * What importing a sheet again would change (docs/spec.md §7). People are
 * matched by their key in the sheet, scoped to the sheet's name, so two
 * sheets that both use "p1" never meet.
 *
 * Each field is a three-way comparison between what the sheet said at the
 * last import (the person's `importedValues`), what the wiki has now and what
 * the sheet says now:
 *
 * - sheet unchanged, wiki changed: someone edited the wiki since. Keep it
 *   (listed, so the sheet can be brought up to date).
 * - sheet changed, wiki unchanged: an update.
 * - both changed, differently: a conflict. The wiki's value stays unless the
 *   admin picks the sheet's.
 *
 * A column the sheet doesn't have (`plan.absent`: removed, or its heading
 * misspelt) says nothing, which isn't "empty": its field is not compared or
 * written, and what the sheet last said about it is remembered as it was, so
 * the comparison is right again when the column comes back. See `saidNow`.
 *
 * Pure, so it's tested without a database; loading the wiki's side is in
 * apply.ts.
 */

export interface WikiPerson {
  id: number
  name: string
  slug?: string | null
  importSource?: string | null
  importKey?: string | null
  /** What the sheet said at the last import. */
  importedValues?: Values | null
  values: Values
  /** A change waiting for review, or unpublished: an import must not write over it. */
  blocked?: 'pending' | 'unpublished'
}

export interface WikiState {
  /** People imported from any sheet; only this sheet's are matched. */
  people: WikiPerson[]
  /** Every published person, for the ancestry check. */
  allIds: number[]
  parentLinks: { parentId: number; childId: number; kind: ParentKind }[]
  partnerships: {
    aId: number
    bId: number
    order?: number | null
    start?: FuzzyDate | null
    end?: FuzzyDate | null
    endReason?: PartnershipEnd | null
  }[]
}

export interface FieldChange {
  field: ImportField
  wiki: unknown
  sheet: unknown
  /** Changed in the wiki since the last import too: the wiki's value is kept unless the admin picks the sheet's. */
  conflict?: boolean
}

export interface PersonRef {
  id: number
  key: string
  name: string
  slug?: string | null
}

export interface PersonUpdate extends PersonRef {
  changes: FieldChange[]
  /** The sheet's values, remembered for the next import. */
  snapshot: Values
}

export interface KeptEdit extends PersonRef {
  /** Changed in the wiki since the last import; the sheet still has the old value. */
  fields: { field: ImportField; wiki: unknown; sheet: unknown }[]
}

export interface ImportDiff {
  create: ImportPerson[]
  /** People to write: with changes, or only the remembered sheet values. */
  update: PersonUpdate[]
  unchanged: number
  kept: KeptEdit[]
  skipped: (PersonRef & { reason: 'pending' | 'unpublished' })[]
  /** In the wiki from this sheet, but no longer in it. Never removed by an import. */
  missing: PersonRef[]
  parentLinks: ImportPlan['parentLinks']
  partnerships: ImportPlan['partnerships']
  /** Links and partnerships the sheet and the wiki disagree on, which an import leaves alone. */
  notes: { kind: 'parentLink' | 'partnership'; a: string; b: string; field: LinkField; wiki: unknown; sheet: unknown }[]
  /** Links and partnerships between this sheet's people that the sheet no longer has. */
  missingLinks: { kind: 'parentLink' | 'partnership'; a: string; b: string }[]
  errors: string[]
  /** Columns the sheet had at the last import and has lost, with how many people keep their value. */
  warnings: string[]
}

export type LinkField = 'kind' | 'order' | 'start' | 'end' | 'endReason'

/** Dates compare like a person's dates; the rest as they are. */
const linkValue = (field: LinkField, value: unknown) => comparable(field === 'start' || field === 'end' ? 'birth' : field, value)

const sheetName = (p: ImportPerson) => p.displayName || [p.givenName, p.familyName].filter(Boolean).join(' ')

const pair = (a: string | number, b: string | number) => [String(a), String(b)].sort().join('|')

export function diffImport(plan: ImportPlan, source: string, wiki: WikiState, t: LibTranslator): ImportDiff {
  const fields = plan.fields ?? [...IMPORT_FIELDS]
  const diff: ImportDiff = {
    create: [],
    update: [],
    unchanged: 0,
    kept: [],
    skipped: [],
    missing: [],
    parentLinks: [],
    partnerships: [],
    notes: [],
    missingLinks: [],
    errors: [],
    warnings: [],
  }
  const absent = new Set(plan.absent ?? [])
  /** Per absent column, the people who had a value from this sheet and keep it. */
  const leftAlone = new Map<ImportField, number>()

  const ours = new Map<string, WikiPerson>()
  for (const p of wiki.people) {
    // The first wins if a key was somehow imported twice.
    if (p.importSource === source && p.importKey && !ours.has(p.importKey)) ours.set(p.importKey, p)
  }
  const inSheet = new Set(plan.people.map((p) => p.key))

  for (const row of plan.people) {
    const person = ours.get(row.key)
    if (!person) {
      diff.create.push(row)
      continue
    }
    const ref: PersonRef = { id: person.id, key: row.key, name: person.name, slug: person.slug }
    if (person.blocked) {
      diff.skipped.push({ ...ref, reason: person.blocked })
      continue
    }
    const base = person.importedValues ?? {}
    const sheet = saidNow(row, base, absent, fields)
    for (const field of absent) {
      if (!(field in sheet) && !empty(base[field])) leftAlone.set(field, (leftAlone.get(field) ?? 0) + 1)
    }
    const changes: FieldChange[] = []
    const kept: KeptEdit['fields'] = []
    for (const field of fields) {
      if (!(field in sheet)) continue
      const [s, w] = [sheet[field], person.values[field] ?? null]
      if (same(s, w)) continue
      const hasBase = field in base
      if (hasBase && same(s, base[field])) kept.push({ field, wiki: w, sheet: s })
      else if (hasBase && same(w, base[field])) changes.push({ field, wiki: w, sheet: s })
      else changes.push({ field, wiki: w, sheet: s, conflict: true })
    }
    // Where the sheet says nothing now, what it last said is kept.
    const snapshot = Object.fromEntries(fields.map((f) => [f, f in sheet ? sheet[f] : (base[f] ?? null)])) as Values
    if (kept.length) diff.kept.push({ ...ref, fields: kept })
    if (changes.length || !same(snapshot, pick(base, fields))) diff.update.push({ ...ref, changes, snapshot })
    if (!changes.length) diff.unchanged++
  }

  for (const field of fields) {
    const count = leftAlone.get(field)
    if (count) diff.warnings.push(t('import.columnGone', { column: COLUMN_OF[field] ?? field, count }))
  }

  for (const [key, person] of ours) {
    if (!inSheet.has(key)) diff.missing.push({ id: person.id, key, name: person.name, slug: person.slug })
  }

  // Links and partnerships: by the people they join, in the wiki's ids.
  const idOf = (key: string) => {
    const person = ours.get(key)
    return person ? String(person.id) : `new:${key}`
  }
  const names = new Map(plan.people.map((p) => [p.key, ours.get(p.key)?.name ?? sheetName(p)]))
  const keyOfId = new Map([...ours].filter(([key]) => inSheet.has(key)).map(([key, p]) => [String(p.id), key]))
  const nameOfId = (id: number) => names.get(keyOfId.get(String(id))!) ?? String(id)

  const wikiLinks = new Map(wiki.parentLinks.map((l) => [`${l.parentId}>${l.childId}`, l]))
  const sheetLinks = new Set<string>()
  for (const link of plan.parentLinks) {
    const id = `${idOf(link.parentKey)}>${idOf(link.childKey)}`
    sheetLinks.add(id)
    const existing = wikiLinks.get(id)
    if (!existing) diff.parentLinks.push(link)
    else if (existing.kind !== link.kind) {
      const [a, b] = [names.get(link.parentKey)!, names.get(link.childKey)!]
      diff.notes.push({ kind: 'parentLink', a, b, field: 'kind', wiki: existing.kind, sheet: link.kind })
    }
  }
  for (const l of wiki.parentLinks) {
    if (keyOfId.has(String(l.parentId)) && keyOfId.has(String(l.childId)) && !sheetLinks.has(`${l.parentId}>${l.childId}`)) {
      diff.missingLinks.push({ kind: 'parentLink', a: nameOfId(l.parentId), b: nameOfId(l.childId) })
    }
  }

  const wikiPairs = new Map(wiki.partnerships.map((m) => [pair(m.aId, m.bId), m]))
  const sheetPairs = new Set<string>()
  for (const m of plan.partnerships) {
    const id = pair(idOf(m.aKey), idOf(m.bKey))
    sheetPairs.add(id)
    const existing = wikiPairs.get(id)
    if (!existing) {
      diff.partnerships.push(m)
      continue
    }
    for (const field of ['order', 'start', 'end', 'endReason'] as const) {
      const [s, w] = [linkValue(field, m[field]), linkValue(field, existing[field])]
      if (!same(s, w)) {
        diff.notes.push({ kind: 'partnership', a: names.get(m.aKey)!, b: names.get(m.bKey)!, field, wiki: w, sheet: s })
      }
    }
  }
  for (const m of wiki.partnerships) {
    if (keyOfId.has(String(m.aId)) && keyOfId.has(String(m.bId)) && !sheetPairs.has(pair(m.aId, m.bId))) {
      diff.missingLinks.push({ kind: 'partnership', a: nameOfId(m.aId), b: nameOfId(m.bId) })
    }
  }

  // The sheet was checked for loops on its own; links added to people
  // already in the wiki can close a loop through the wiki's own links.
  const graph = buildGraph({
    people: [...wiki.allIds.map(String), ...diff.create.map((p) => `new:${p.key}`)].map((id) => ({ id, gender: 'unknown' })),
    parentLinks: [
      ...wiki.parentLinks.map((l) => ({ parentId: String(l.parentId), childId: String(l.childId), kind: l.kind })),
      ...diff.parentLinks.map((l) => ({ parentId: idOf(l.parentKey), childId: idOf(l.childKey), kind: l.kind })),
    ],
    partnerships: [],
  })
  for (const link of diff.parentLinks) {
    if (isAncestor(graph, idOf(link.childKey), idOf(link.parentKey))) {
      diff.errors.push(t('import.loopWithWiki', { child: names.get(link.childKey)!, parent: names.get(link.parentKey)! }))
    }
  }
  return diff
}

const empty = (value: unknown) => value === null || value === undefined || (Array.isArray(value) && !value.length)

const fullName = (given: unknown, family: unknown) => [given, family].filter(Boolean).join(' ')

/**
 * What the sheet says about one person now: only the fields it can speak
 * for. A field whose column is absent is left out, so it's neither compared
 * nor written.
 *
 * Two fields are worked out from other columns when their own is blank, and
 * so can still follow the sheet without their column: the display name
 * (given + family name) and "living" (no death date, not impossibly old).
 * They're worked out from what the sheet says now, or last said where that
 * column is absent too. But only if what the sheet last said was itself the
 * worked-out value: a display name or a "not living" the sheet once stated
 * can't be re-derived, and is left alone like any other absent column.
 */
function saidNow(row: ImportPerson, base: Values, absent: ReadonlySet<ImportField>, fields: readonly ImportField[]): Values {
  const sheet = sheetValues(row)
  if (!absent.size) return sheet
  const said = Object.fromEntries(fields.filter((f) => !absent.has(f)).map((f) => [f, sheet[f]])) as Values
  const last = (f: ImportField) => (absent.has(f) ? (base[f] ?? null) : sheet[f])
  type Dated = Parameters<typeof assumedLiving>[0]

  if (fields.includes('displayName')) {
    const derived = fullName(last('givenName'), last('familyName'))
    if (!absent.has('displayName')) said.displayName = row.displayName ? sheet.displayName : derived
    else if (base.displayName && base.displayName === fullName(base.givenName, base.familyName)) said.displayName = derived
  }
  if (fields.includes('isLiving')) {
    const assumed = assumedLiving(last('birth') as Dated, last('death') as Dated)
    if (!absent.has('isLiving')) said.isLiving = row.livingStated ? sheet.isLiving : assumed
    else if ('isLiving' in base && base.isLiving === assumedLiving(base.birth as Dated, base.death as Dated)) said.isLiving = assumed
  }
  return said
}

const pick = (values: Values, fields: readonly ImportField[]) =>
  Object.fromEntries(fields.map((f) => [f, values[f] ?? null])) as Values
