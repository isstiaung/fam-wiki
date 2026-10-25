import Papa from 'papaparse'

import { buildGraph, isAncestor } from '@/lib/family/graph'
import { parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { NAKSHATRA_OPTIONS, optionValue, RASI_OPTIONS } from '@/lib/family/traditional'
import type { FuzzyDate, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'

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
  nativePlace?: string
  currentLocation?: string
  phone?: string
  email?: string
  occupation?: string
  nakshatram?: string
  rasi?: string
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
}

const PEOPLE_COLUMNS = [
  'key', 'given_name', 'family_name', 'display_name', 'nicknames', 'gender', 'birth_date',
  'birth_order', 'death_date', 'is_living', 'father_key', 'mother_key', 'parent_kind',
  'native_place', 'current_city', 'phone', 'email', 'occupation', 'nakshatram', 'rasi',
]
const PARTNERSHIP_COLUMNS = ['person_key', 'partner_key', 'order', 'start_date', 'end_date', 'end_reason']

type Row = Record<string, string>

function parse(text: string, label: string, expected: string[], plan: ImportPlan): Row[] {
  if (!text.trim()) return []
  const result = Papa.parse<Row>(text.replace(/^﻿/, ''), {
    header: true,
    delimiter: ',', // Google Sheets' CSV export

    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
    transform: (v) => v.trim(),
  })
  for (const e of result.errors) plan.errors.push(`${label} row ${(e.row ?? 0) + 2}: ${e.message}`)
  const headers = result.meta.fields ?? []
  const unknown = headers.filter((h) => h && !expected.includes(h))
  if (unknown.length) plan.warnings.push(`${label}: ignoring unknown columns ${unknown.join(', ')}.`)
  return result.data
}

const GENDERS: Record<string, Gender> = {
  m: 'male', male: 'male', f: 'female', female: 'female', '': 'unknown', u: 'unknown', unknown: 'unknown',
}
const KINDS: ParentKind[] = ['biological', 'adoptive', 'step', 'guardian']
const ENDS: PartnershipEnd[] = ['death', 'divorce', 'separation']
const yes = (v: string) => ['y', 'yes', 'true', '1'].includes(v.toLowerCase())
const no = (v: string) => ['n', 'no', 'false', '0'].includes(v.toLowerCase())
const optional = (v: string | undefined) => (v ? v : undefined)

export function planImport(peopleCsv: string, partnershipsCsv = ''): ImportPlan {
  const plan: ImportPlan = { people: [], parentLinks: [], partnerships: [], errors: [], warnings: [] }
  const rows = parse(peopleCsv, 'People', PEOPLE_COLUMNS, plan)
  if (!rows.length) plan.errors.push('People: no rows found.')

  const date = (value: string, where: string) => {
    const d = parseFuzzyDateInput(value)
    if (d === 'invalid') {
      plan.errors.push(`${where}: “${value}” isn’t a date (use 1968, 1968-04, 1960s or c. 1968).`)
      return null
    }
    return d
  }

  const traditional = (value: string | undefined, options: { value: string }[], column: string, where: string) => {
    if (!value) return undefined
    const v = optionValue(value)
    if (options.some((o) => o.value === v)) return v
    plan.errors.push(`${where}: “${value}” isn’t a ${column} we know.`)
    return undefined
  }

  rows.forEach((r, i) => {
    const row = i + 2 // header is row 1
    const where = `People row ${row}`
    const key = r.key
    if (!key) return plan.errors.push(`${where}: missing key.`)
    if (plan.people.some((p) => p.key === key)) return plan.errors.push(`${where}: duplicate key “${key}”.`)
    if (!r.given_name) plan.errors.push(`${where}: missing given_name.`)

    const gender = GENDERS[(r.gender ?? '').toLowerCase()]
    if (!gender) plan.errors.push(`${where}: gender must be M, F or empty.`)
    const birthOrder = r.birth_order ? Number(r.birth_order) : undefined
    if (birthOrder !== undefined && !(Number.isInteger(birthOrder) && birthOrder >= 1)) {
      plan.errors.push(`${where}: birth_order must be 1, 2, 3…`)
    }
    const death = date(r.death_date ?? '', where)
    const living = r.is_living ?? ''
    if (living && !yes(living) && !no(living)) plan.errors.push(`${where}: is_living must be yes or no.`)

    plan.people.push({
      key,
      row,
      givenName: r.given_name || 'Unknown',
      familyName: optional(r.family_name),
      displayName: optional(r.display_name),
      nicknames: (r.nicknames ?? '').split(';').map((n) => n.trim()).filter(Boolean),
      gender: gender ?? 'unknown',
      birth: date(r.birth_date ?? '', where),
      death,
      birthOrder: Number.isInteger(birthOrder) ? birthOrder : undefined,
      // Living unless a death date or an explicit "no" says otherwise.
      isLiving: living ? yes(living) : !death,
      nativePlace: optional(r.native_place),
      currentLocation: optional(r.current_city),
      phone: optional(r.phone),
      email: optional(r.email),
      occupation: optional(r.occupation),
      nakshatram: traditional(r.nakshatram, NAKSHATRA_OPTIONS, 'nakshatram', where),
      rasi: traditional(r.rasi, RASI_OPTIONS, 'rasi', where),
    })

    const kind = (r.parent_kind || 'biological').toLowerCase() as ParentKind
    if (!KINDS.includes(kind)) plan.errors.push(`${where}: parent_kind must be ${KINDS.join(', ')}.`)
    if (r.father_key && r.father_key === r.mother_key) {
      plan.errors.push(`${where}: father_key and mother_key are the same person.`)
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
      plan.errors.push(`People row ${child.row}: parent key “${link.parentKey}” isn’t in the sheet.`)
    } else if (link.parentKey === link.childKey) {
      plan.errors.push(`People row ${child.row}: someone can’t be their own parent.`)
    }
  }

  const seenPairs = new Set<string>()
  parse(partnershipsCsv, 'Partnerships', PARTNERSHIP_COLUMNS, plan).forEach((r, i) => {
    const where = `Partnerships row ${i + 2}`
    if (!keys.has(r.person_key)) return plan.errors.push(`${where}: person_key “${r.person_key}” isn’t in the People sheet.`)
    if (!keys.has(r.partner_key)) return plan.errors.push(`${where}: partner_key “${r.partner_key}” isn’t in the People sheet.`)
    if (r.person_key === r.partner_key) return plan.errors.push(`${where}: someone can’t partner themselves.`)
    const pair = [r.person_key, r.partner_key].sort().join('|')
    if (seenPairs.has(pair)) return plan.errors.push(`${where}: ${r.person_key} and ${r.partner_key} are already partners in this sheet.`)
    seenPairs.add(pair)
    const endReason = optional(r.end_reason?.toLowerCase()) as PartnershipEnd | undefined
    if (endReason && !ENDS.includes(endReason)) plan.errors.push(`${where}: end_reason must be ${ENDS.join(', ')} or empty.`)
    const order = r.order ? Number(r.order) : undefined
    plan.partnerships.push({
      aKey: r.person_key,
      bKey: r.partner_key,
      order: Number.isInteger(order) ? order : undefined,
      start: date(r.start_date ?? '', where),
      end: date(r.end_date ?? '', where),
      endReason,
    })
  })

  // Nobody may be their own ancestor (other loops in the graph are fine).
  const graph = buildGraph({
    people: plan.people.map((p) => ({ id: p.key, gender: p.gender })),
    parentLinks: plan.parentLinks
      .filter((l) => keys.has(l.parentKey))
      .map((l) => ({ parentId: l.parentKey, childId: l.childKey, kind: l.kind })),
    partnerships: [],
  })
  for (const p of plan.people) {
    if (isAncestor(graph, p.key, p.key)) plan.errors.push(`People row ${p.row}: “${p.key}” would be their own ancestor.`)
  }
  return plan
}
