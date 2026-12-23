import Papa from 'papaparse'

import { buildGraph, isAncestor } from '@/lib/family/graph'
import { dateRange, parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { NAKSHATRA_OPTIONS, optionValue, RASI_OPTIONS } from '@/lib/family/traditional'
import type { FuzzyDate, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'
import type { LibTranslator } from '@/lib/translator'
import { IMPORT_FIELDS, type ImportField } from './values'

/**
 * Spreadsheet import (docs/spec.md §7). Two CSVs exported from the template
 * Google Sheet: People (one row per person, parents by key) and an optional
 * Partnerships sheet. Keys only need to be unique within the import.
 */

export interface ImportPerson {
  key: string
  row: number
  givenName: string
  familyName?: string
  displayName?: string
  nicknames: string[]
  gender: Gender
  birth: FuzzyDate | null
  death: FuzzyDate | null
  birthOrder?: number
  isLiving: boolean
  /** The sheet said so in its is_living column, rather than leaving it to the dates. */
  livingStated?: boolean
  nativePlace?: string
  currentLocation?: string
  phone?: string
  email?: string
  occupation?: string
  education?: string
  nakshatram?: string
  rasi?: string
  isPlaceholder?: boolean
}

export interface ImportPlan {
  people: ImportPerson[]
  parentLinks: { parentKey: string; childKey: string; kind: ParentKind }[]
  partnerships: {
    aKey: string
    bKey: string
    order?: number
    start: FuzzyDate | null
    end: FuzzyDate | null
    endReason?: PartnershipEnd
  }[]
  errors: string[]
  warnings: string[]
  /**
   * The person fields this kind of file has columns for. A re-import compares
   * and updates only these, so a field the sheet can't hold (education, say)
   * isn't reported as "missing from the sheet" or cleared.
   */
  fields?: ImportField[]
  /**
   * Those of `fields` this particular sheet has no column for: one it never
   * had, one that was removed, or one whose heading is misspelt (and so
   * reported as an unknown column). The sheet says nothing about them, which
   * is not the same as saying they're empty: a re-import leaves them alone
   * (see diffImport).
   */
  absent?: ImportField[]
}

const PEOPLE_COLUMNS = [
  'key', 'given_name', 'family_name', 'display_name', 'nicknames', 'gender', 'birth_date',
  'birth_order', 'death_date', 'is_living', 'father_key', 'mother_key', 'parent_kind',
  'native_place', 'current_city', 'phone', 'email', 'occupation', 'nakshatram', 'rasi',
]
/** The template has no education or placeholder columns. */
const SHEET_FIELDS = IMPORT_FIELDS.filter((f) => f !== 'education' && f !== 'isPlaceholder')
/** The column each of those is read from. */
export const COLUMN_OF: Partial<Record<ImportField, string>> = {
  givenName: 'given_name',
  familyName: 'family_name',
  displayName: 'display_name',
  nicknames: 'nicknames',
  gender: 'gender',
  birth: 'birth_date',
  death: 'death_date',
  birthOrder: 'birth_order',
  isLiving: 'is_living',
  nativePlace: 'native_place',
  currentLocation: 'current_city',
  phone: 'phone',
  email: 'email',
  occupation: 'occupation',
  nakshatram: 'nakshatram',
  rasi: 'rasi',
}
/**
 * What Payload's email fields accept (its `email` validation), so an address
 * the wiki would refuse is reported by the check, not half-way through writing.
 */
const EMAIL =
  /^(?!.*\.\.)[\w!#$%&'*+/=?^`{|}~-](?:[\w!#$%&'*+/=?^`{|}~.-]*[\w!#$%&'*+/=?^`{|}~-])?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i
const PARTNERSHIP_COLUMNS = ['person_key', 'partner_key', 'order', 'start_date', 'end_date', 'end_reason']

type Row = Record<string, string>

/** Older than this with no death date, an imported person is assumed to have died. */
export const OLDEST_LIVING = 105
type Sheet = 'people' | 'partnerships'

type DateLike = { value?: string | null; precision?: string | null } | null | undefined

/** Born so long ago that, with no death date, they're taken to have died. */
const tooOldToBeLiving = (birth: DateLike, now = new Date()) =>
  birth?.value ? (dateRange(birth as FuzzyDate)?.[1] ?? Infinity) / 10000 < now.getFullYear() - OLDEST_LIVING : false

/** Whether someone the sheet says nothing about is taken to be living: no death date, and not impossibly old. */
export const assumedLiving = (birth: DateLike, death: DateLike) => !death?.value && !tooOldToBeLiving(birth)

function parse(text: string, sheet: Sheet, expected: string[], plan: ImportPlan, t: LibTranslator): { rows: Row[]; headers: string[] } {
  if (!text.trim()) return { rows: [], headers: [] }
  const result = Papa.parse<Row>(text.replace(/^﻿/, ''), {
    header: true,
    delimiter: ',', // Google Sheets' CSV export

    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
    transform: (v) => v.trim(),
  })
  for (const e of result.errors) {
    const where = t('import.where', { sheet, row: String((e.row ?? 0) + 2) })
    plan.errors.push(t('import.parseError', { where, message: e.message }))
  }
  const headers = result.meta.fields ?? []
  const unknown = headers.filter((h) => h && !expected.includes(h))
  if (unknown.length) {
    plan.warnings.push(t('import.unknownColumns', { sheet: t('import.sheet', { sheet }), columns: unknown.join(', ') }))
  }
  return { rows: result.data, headers }
}

const GENDERS: Record<string, Gender> = {
  m: 'male', male: 'male', f: 'female', female: 'female', '': 'unknown', u: 'unknown', unknown: 'unknown',
}
const KINDS: ParentKind[] = ['biological', 'adoptive', 'step', 'guardian']
const ENDS: PartnershipEnd[] = ['death', 'divorce', 'separation']
const yes = (v: string) => ['y', 'yes', 'true', '1'].includes(v.toLowerCase())
const no = (v: string) => ['n', 'no', 'false', '0'].includes(v.toLowerCase())
const optional = (v: string | undefined) => (v ? v : undefined)

/** Problems are reported in the reader's language, so `t` is the 'lib' translator. */
export function planImport(peopleCsv: string, t: LibTranslator, partnershipsCsv = ''): ImportPlan {
  const plan: ImportPlan = { people: [], parentLinks: [], partnerships: [], errors: [], warnings: [], fields: SHEET_FIELDS }
  // Row numbers go in as text: as numbers they'd be formatted "1,234".
  const peopleRow = (row: number) => t('import.where', { sheet: 'people', row: String(row) })
  const { rows, headers } = parse(peopleCsv, 'people', PEOPLE_COLUMNS, plan, t)
  if (!rows.length) plan.errors.push(t('import.noPeople'))
  plan.absent = SHEET_FIELDS.filter((f) => !headers.includes(COLUMN_OF[f]!))

  const date = (value: string, where: string) => {
    const d = parseFuzzyDateInput(value)
    if (d === 'invalid') {
      plan.errors.push(t('import.badDate', { where, value }))
      return null
    }
    return d
  }

  const traditional = (value: string | undefined, options: { value: string }[], column: string, where: string) => {
    if (!value) return undefined
    const v = optionValue(value)
    if (options.some((o) => o.value === v)) return v
    plan.errors.push(t('import.unknownOption', { where, value, column }))
    return undefined
  }

  rows.forEach((r, i) => {
    const row = i + 2 // header is row 1
    const where = peopleRow(row)
    const key = r.key
    if (!key) return plan.errors.push(t('import.missingKey', { where }))
    if (plan.people.some((p) => p.key === key)) return plan.errors.push(t('import.duplicateKey', { where, key }))
    if (!r.given_name) plan.errors.push(t('import.missingGivenName', { where }))

    const gender = GENDERS[(r.gender ?? '').toLowerCase()]
    if (!gender) plan.errors.push(t('import.badGender', { where }))
    const birthOrder = r.birth_order ? Number(r.birth_order) : undefined
    if (birthOrder !== undefined && !(Number.isInteger(birthOrder) && birthOrder >= 1)) {
      plan.errors.push(t('import.badBirthOrder', { where }))
    }
    const death = date(r.death_date ?? '', where)
    const living = r.is_living ?? ''
    if (living && !yes(living) && !no(living)) plan.errors.push(t('import.badIsLiving', { where }))

    const birth = date(r.birth_date ?? '', where)
    // A blank "living" means living, unless they'd be impossibly old: a
    // grandparent's grandparent with no death date isn't having birthdays.
    const tooOld = !living && !death && tooOldToBeLiving(birth)
    if (tooOld) plan.warnings.push(t('import.assumedNotLiving', { where, name: r.given_name || key }))
    if (r.email && !EMAIL.test(r.email)) plan.errors.push(t('import.badEmail', { where, value: r.email }))

    plan.people.push({
      key,
      row,
      givenName: r.given_name || 'Unknown',
      familyName: optional(r.family_name),
      displayName: optional(r.display_name),
      nicknames: (r.nicknames ?? '').split(';').map((n) => n.trim()).filter(Boolean),
      gender: gender ?? 'unknown',
      birth,
      death,
      birthOrder: Number.isInteger(birthOrder) ? birthOrder : undefined,
      // Living unless a death date, an explicit "no" or their age says otherwise.
      isLiving: living ? yes(living) : assumedLiving(birth, death),
      livingStated: Boolean(living),
      nativePlace: optional(r.native_place),
      currentLocation: optional(r.current_city),
      phone: optional(r.phone),
      email: r.email && EMAIL.test(r.email) ? r.email : undefined,
      occupation: optional(r.occupation),
      nakshatram: traditional(r.nakshatram, NAKSHATRA_OPTIONS, 'nakshatram', where),
      rasi: traditional(r.rasi, RASI_OPTIONS, 'rasi', where),
    })

    const kind = (r.parent_kind || 'biological').toLowerCase() as ParentKind
    if (!KINDS.includes(kind)) plan.errors.push(t('import.badParentKind', { where, kinds: KINDS.join(', ') }))
    if (r.father_key && r.father_key === r.mother_key) {
      plan.errors.push(t('import.sameParents', { where }))
    }
    for (const parentKey of new Set([r.father_key, r.mother_key].filter(Boolean))) {
      plan.parentLinks.push({ parentKey, childKey: key, kind })
    }
  })

  const keys = new Set(plan.people.map((p) => p.key))
  const byKey = new Map(plan.people.map((p) => [p.key, p]))
  for (const link of plan.parentLinks) {
    const child = byKey.get(link.childKey)!
    if (!keys.has(link.parentKey)) {
      plan.errors.push(t('import.unknownParent', { where: peopleRow(child.row), key: link.parentKey }))
    } else if (link.parentKey === link.childKey) {
      plan.errors.push(t('import.ownParent', { where: peopleRow(child.row) }))
    }
  }

  const seenPairs = new Set<string>()
  parse(partnershipsCsv, 'partnerships', PARTNERSHIP_COLUMNS, plan, t).rows.forEach((r, i) => {
    const where = t('import.where', { sheet: 'partnerships', row: String(i + 2) })
    if (!keys.has(r.person_key)) return plan.errors.push(t('import.unknownPerson', { where, key: r.person_key }))
    if (!keys.has(r.partner_key)) return plan.errors.push(t('import.unknownPartner', { where, key: r.partner_key }))
    if (r.person_key === r.partner_key) return plan.errors.push(t('import.selfPartner', { where }))
    const pair = [r.person_key, r.partner_key].sort().join('|')
    if (seenPairs.has(pair)) {
      return plan.errors.push(t('import.alreadyPartners', { where, a: r.person_key, b: r.partner_key }))
    }
    seenPairs.add(pair)
    const endReason = optional(r.end_reason?.toLowerCase()) as PartnershipEnd | undefined
    if (endReason && !ENDS.includes(endReason)) {
      plan.errors.push(t('import.badEndReason', { where, reasons: ENDS.join(', ') }))
    }
    // As the wiki stores it (a whole number from 1): 0 or "first" would be refused only when written.
    const order = r.order ? Number(r.order) : undefined
    const goodOrder = order === undefined || (Number.isInteger(order) && order >= 1)
    if (!goodOrder) plan.errors.push(t('import.badPartnershipOrder', { where }))
    plan.partnerships.push({
      aKey: r.person_key,
      bKey: r.partner_key,
      order: goodOrder ? order : undefined,
      start: date(r.start_date ?? '', where),
      end: date(r.end_date ?? '', where),
      endReason,
    })
  })

  checkAncestry(plan, t, (p) => peopleRow(p.row))
  return plan
}

/** Nobody may be their own ancestor (other loops in the graph are fine). Shared with the GEDCOM import. */
export function checkAncestry(plan: ImportPlan, t: LibTranslator, where: (p: ImportPerson) => string) {
  const keys = new Set(plan.people.map((p) => p.key))
  const graph = buildGraph({
    people: plan.people.map((p) => ({ id: p.key, gender: p.gender })),
    parentLinks: plan.parentLinks
      .filter((l) => keys.has(l.parentKey))
      .map((l) => ({ parentId: l.parentKey, childId: l.childKey, kind: l.kind })),
    partnerships: [],
  })
  for (const p of plan.people) {
    if (isAncestor(graph, p.key, p.key)) plan.errors.push(t('import.ownAncestor', { where: where(p), key: p.key }))
  }
}
