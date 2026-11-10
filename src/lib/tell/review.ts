import { z } from 'zod'

import { buildGraph, isAncestor } from '@/lib/family/graph'
import { compareFuzzyDates, dateRange, parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { NAKSHATRA_OPTIONS, optionValue, RASI_OPTIONS } from '@/lib/family/traditional'
import type { FuzzyDate, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'
import type { ImportPerson, ImportPlan } from '@/lib/import/plan'
import type { LibTranslator } from '@/lib/translator'
import {
  END_REASONS,
  fuzzyText,
  GENDERS,
  PARENT_KINDS,
  type FactField,
  type Proposal,
  type ProposedFact,
  type RosterFamily,
  type RosterPerson,
} from './schema'

/**
 * Turns Claude's proposal plus the admin's ticks and edits into a checked
 * plan: new people, parent links and partnerships in the spreadsheet import's
 * shape (so the import's apply and undo machinery creates them), plus
 * updates to people already in the tree, memories and article paragraphs.
 * Pure: the review form uses the same functions to flag conflicts as you edit.
 */

export interface KnownPerson extends RosterPerson {
  birthOrder?: number | null
  education?: string | null
  /** A member's change to this person is waiting for review. */
  pending?: boolean
}

export interface FamilySnapshot extends RosterFamily {
  people: KnownPerson[]
  /** Each person's article, and whether an edit to it is waiting for review. */
  articles: { personId: number; pending: boolean }[]
}

/** What the admin decided for each proposed item, in the proposal's order. */
export const Decisions = z.object({
  people: z.array(
    z.object({
      include: z.boolean(),
      existingId: z.number().int().nullable(),
      givenName: z.string().max(200),
      familyName: z.string().max(200),
      gender: z.enum(GENDERS),
    }),
  ),
  facts: z.array(z.object({ include: z.boolean(), value: z.string().max(2000) })),
  parentLinks: z.array(z.object({ include: z.boolean(), kind: z.enum(PARENT_KINDS) })),
  partnerships: z.array(
    z.object({
      include: z.boolean(),
      order: z.number().int().nullable(),
      start: z.string().max(40),
      end: z.string().max(40),
      endReason: z.enum(END_REASONS).nullable(),
    }),
  ),
  stories: z.array(
    z.object({
      include: z.boolean(),
      use: z.enum(['memory', 'article']),
      title: z.string().max(200),
      text: z.string().max(20_000),
      occurredOn: z.string().max(40),
    }),
  ),
  /** Attach the original scan or photo to the memories (it becomes visible with them). */
  attachSource: z.boolean(),
})
export type Decisions = z.infer<typeof Decisions>

/** Most records one apply may write: Workers cap the database queries one request can make. */
export const MAX_APPLY_RECORDS = 60

// ---------- Facts ----------

type FactValue = FuzzyDate | boolean | number | string

/** Reads a fact as typed in the review form; null when it isn't a valid value for the field. */
export function parseFact(field: FactField, raw: string): FactValue | null {
  const value = raw.trim()
  if (!value) return null
  switch (field) {
    case 'birth':
    case 'death': {
      const date = parseFuzzyDateInput(value)
      return date === 'invalid' ? null : date
    }
    case 'isLiving': {
      const v = value.toLowerCase()
      if (['yes', 'y', 'true', 'living', 'alive'].includes(v)) return true
      if (['no', 'n', 'false', 'dead', 'died', 'deceased'].includes(v)) return false
      return null
    }
    case 'birthOrder': {
      const n = Number(value)
      return Number.isInteger(n) && n >= 1 ? n : null
    }
    case 'nakshatram':
    case 'rasi': {
      const options = field === 'nakshatram' ? NAKSHATRA_OPTIONS : RASI_OPTIONS
      const v = optionValue(value)
      return options.some((o) => o.value === v) ? v : null
    }
    default:
      return value.slice(0, 200)
  }
}

/** A field's value on someone already in the tree. */
function currentOf(person: KnownPerson, field: FactField): FactValue | string[] | null {
  switch (field) {
    case 'birth':
      return person.birth
    case 'death':
      return person.death
    case 'isLiving':
      return person.isLiving
    case 'nickname':
      return person.nicknames
    default:
      return person[field] ?? null
  }
}

/** How a value reads in the review form and in messages. */
export function factText(field: FactField, value: FactValue | string[] | null | undefined): string {
  if (value == null) return ''
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') return fuzzyText(value)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (field === 'nakshatram' || field === 'rasi') {
    const options = field === 'nakshatram' ? NAKSHATRA_OPTIONS : RASI_OPTIONS
    return options.find((o) => o.value === value)?.label ?? String(value)
  }
  return String(value)
}

/**
 * - new: for someone being created
 * - fill: the tree has nothing for this yet
 * - refine: a more precise date inside the one the tree has
 * - same: the tree already says this
 * - conflict: the tree says something else (shown, unticked by default)
 * - invalid: not a value this field takes
 */
export type FactStatus = 'new' | 'fill' | 'refine' | 'same' | 'conflict' | 'invalid'

export function factStatus(
  field: FactField,
  raw: string,
  existing: KnownPerson | undefined,
): { status: FactStatus; current: string } {
  const value = parseFact(field, raw)
  if (value === null) return { status: 'invalid', current: existing ? factText(field, currentOf(existing, field)) : '' }
  if (!existing) return { status: 'new', current: '' }

  const current = currentOf(existing, field)
  const shown = factText(field, current)
  if (field === 'nickname') {
    const names = (current as string[]).map((n) => n.toLowerCase())
    return { status: names.includes(String(value).toLowerCase()) ? 'same' : 'fill', current: shown }
  }
  if (field === 'isLiving') {
    if (current === value) return { status: 'same', current: shown }
    // The tree assumes "living" until told otherwise, so "not living" fills a gap.
    return { status: value === false ? 'fill' : 'conflict', current: shown }
  }
  if (current == null || current === '') return { status: 'fill', current: '' }
  if (field === 'birth' || field === 'death') {
    const a = current as FuzzyDate
    const b = value as FuzzyDate
    if (a.value === b.value && a.precision === b.precision) return { status: 'same', current: shown }
    const ra = dateRange({ ...a, circa: false })
    const rb = dateRange({ ...b, circa: false })
    const inside = ra && rb && rb[0] >= ra[0] && rb[1] <= ra[1]
    return { status: inside ? 'refine' : 'conflict', current: shown }
  }
  const same =
    typeof value === 'string' ? value.toLowerCase() === String(current).toLowerCase() : value === current
  return { status: same ? 'same' : 'conflict', current: shown }
}

// ---------- Starting point for the review form ----------

const knownById = (family: FamilySnapshot) => new Map(family.people.map((p) => [p.id, p]))

/** Whether a link or partnership is already in the tree. */
function linkExists(family: FamilySnapshot, parentId: number, childId: number) {
  return family.parentLinks.some((l) => l.parentId === parentId && l.childId === childId)
}
function partnersExist(family: FamilySnapshot, a: number, b: number) {
  return family.partnerships.some((p) => (p.aId === a && p.bId === b) || (p.aId === b && p.bId === a))
}

/**
 * Ticks and values to start the review from. Anything Claude flagged as
 * uncertain, low-confidence matches, facts the tree already has and facts
 * that contradict it all start unticked, so nothing questionable is applied
 * without a deliberate click.
 */
export function initialDecisions(proposal: Proposal, family: FamilySnapshot): Decisions {
  const known = knownById(family)
  const people = proposal.people.map((p) => {
    const existingId = p.existingId !== null && known.has(p.existingId) ? p.existingId : null
    return {
      include: !p.uncertain && !(existingId !== null && p.matchConfidence === 'low'),
      existingId,
      givenName: p.givenName.trim(),
      familyName: p.familyName?.trim() ?? '',
      gender: p.gender,
    }
  })
  const byRef = new Map(proposal.people.map((p, i) => [p.ref, people[i]]))
  const existingOf = (ref: string) => {
    const id = byRef.get(ref)?.existingId
    return id == null ? undefined : known.get(id)
  }

  return {
    people,
    facts: proposal.facts.map((f) => {
      const { status } = factStatus(f.field, f.value, existingOf(f.person))
      return { include: !f.uncertain && ['new', 'fill', 'refine'].includes(status), value: f.value }
    }),
    parentLinks: proposal.parentLinks.map((l) => {
      const parent = byRef.get(l.parent)?.existingId
      const child = byRef.get(l.child)?.existingId
      const exists = parent != null && child != null && linkExists(family, parent, child)
      return { include: !l.uncertain && !exists, kind: l.kind }
    }),
    partnerships: proposal.partnerships.map((m) => {
      const a = byRef.get(m.a)?.existingId
      const b = byRef.get(m.b)?.existingId
      const exists = a != null && b != null && partnersExist(family, a, b)
      return {
        include: !m.uncertain && !exists,
        order: m.order,
        start: m.start ?? '',
        end: m.end ?? '',
        endReason: m.endReason,
      }
    }),
    stories: proposal.stories.map((s) => ({
      include: !s.uncertain,
      use: s.use,
      title: s.title ?? '',
      text: s.text,
      occurredOn: s.occurredOn ?? '',
    })),
    attachSource: false,
  }
}

// ---------- The plan ----------

export interface PersonUpdate {
  personId: number
  /** Fields to set, in the shape Payload takes. */
  data: Record<string, unknown>
  /** For the admin: field, what the tree had, what it gets. */
  changes: { field: FactField; from: string; to: string }[]
}

export interface TellPlan {
  /** New people, parent links and partnerships. Keys are `new:<ref>` or `#<id>` for people in the tree. */
  import: ImportPlan
  /** `#<id>` keys used in `import`, to the ids they stand for. */
  existing: Map<string, number>
  updates: PersonUpdate[]
  entries: { subjects: string[]; source?: string; title?: string; body: string; occurredOn: FuzzyDate | null }[]
  articles: { person: string; paragraphs: string[] }[]
  attachSource: boolean
  /** How many records applying would write, at most MAX_APPLY_RECORDS. */
  records: number
  errors: string[]
  warnings: string[]
}

const FIELD_LABEL = (t: LibTranslator, field: FactField) => t(`tell.field.${field}`)

/** Check the admin's decisions against the tree and build what to apply. */
export function planTelling(
  proposal: Proposal,
  decisions: Decisions,
  family: FamilySnapshot,
  t: LibTranslator,
): TellPlan {
  const plan: TellPlan = {
    import: { people: [], parentLinks: [], partnerships: [], errors: [], warnings: [] },
    existing: new Map(),
    updates: [],
    entries: [],
    articles: [],
    attachSource: decisions.attachSource,
    records: 0,
    errors: [],
    warnings: [],
  }
  const { errors, warnings } = plan

  if (
    decisions.people.length !== proposal.people.length ||
    decisions.facts.length !== proposal.facts.length ||
    decisions.parentLinks.length !== proposal.parentLinks.length ||
    decisions.partnerships.length !== proposal.partnerships.length ||
    decisions.stories.length !== proposal.stories.length
  ) {
    errors.push(t('tell.wrongShape'))
    return plan
  }

  const known = knownById(family)

  // People: each ticked ref becomes a key, `#<id>` for someone in the tree.
  const keyOf = new Map<string, string>()
  const nameOf = new Map<string, string>()
  const newPeople = new Map<string, ImportPerson>()
  proposal.people.forEach((p, i) => {
    const d = decisions.people[i]
    if (!d.include) return
    if (d.existingId !== null) {
      const person = known.get(d.existingId)
      if (!person) return errors.push(t('tell.unknownPerson', { id: String(d.existingId), name: p.givenName }))
      const key = `#${person.id}`
      keyOf.set(p.ref, key)
      nameOf.set(key, person.displayName)
      plan.existing.set(key, person.id)
      return
    }
    const givenName = d.givenName.trim()
    if (!givenName) return errors.push(t('tell.needsName', { ref: p.ref }))
    const key = `new:${p.ref}`
    keyOf.set(p.ref, key)
    nameOf.set(key, [givenName, d.familyName.trim()].filter(Boolean).join(' '))
    newPeople.set(key, {
      key,
      row: i + 1,
      givenName,
      familyName: d.familyName.trim() || undefined,
      nicknames: [],
      gender: d.gender as Gender,
      birth: null,
      death: null,
      isLiving: true,
    })
  })
  const name = (key: string) => nameOf.get(key) ?? key
  let skipped = 0
  const resolve = (...refs: (string | null)[]) => {
    const keys = refs.map((r) => (r === null ? null : keyOf.get(r)))
    if (keys.some((k) => k === undefined)) {
      skipped++
      return null
    }
    return keys as (string | null)[]
  }

  // Facts: fields of new people, or updates to people in the tree.
  const seen = new Map<string, { value: FactValue; raw: string }>()
  const updates = new Map<number, PersonUpdate>()
  proposal.facts.forEach((f: ProposedFact, i) => {
    const d = decisions.facts[i]
    if (!d.include) return
    const keys = resolve(f.person)
    if (!keys) return
    const key = keys[0]!
    const field = f.field
    const value = parseFact(field, d.value)
    if (value === null) {
      return errors.push(t('tell.badValue', { name: name(key), value: d.value, field: FIELD_LABEL(t, field) }))
    }
    if (field !== 'nickname') {
      const already = seen.get(`${key}|${field}`)
      if (already && factText(field, already.value) !== factText(field, value)) {
        return errors.push(t('tell.twoValues', { name: name(key), field: FIELD_LABEL(t, field) }))
      }
      seen.set(`${key}|${field}`, { value, raw: d.value })
    }

    const newPerson = newPeople.get(key)
    if (newPerson) {
      if (field === 'nickname') newPerson.nicknames.push(value as string)
      else if (field === 'birth' || field === 'death') newPerson[field] = value as FuzzyDate
      else (newPerson as unknown as Record<string, unknown>)[field] = value
      return
    }

    const person = known.get(plan.existing.get(key)!)!
    const { status, current } = factStatus(field, d.value, person)
    if (status === 'same') return
    const update = updates.get(person.id) ?? { personId: person.id, data: {}, changes: [] }
    updates.set(person.id, update)
    if (field === 'nickname') {
      const names = (update.data.nicknames as { name: string }[] | undefined) ?? person.nicknames.map((n) => ({ name: n }))
      update.data.nicknames = [...names, { name: value as string }]
    } else {
      update.data[field] = value
    }
    update.changes.push({ field, from: current, to: factText(field, value) })
    if (status === 'conflict') {
      warnings.push(
        t('tell.replaces', { name: person.displayName, field: FIELD_LABEL(t, field), from: current, to: factText(field, value) }),
      )
    }
  })
  for (const p of newPeople.values()) {
    // Living unless a death date or an explicit "no" says otherwise, as in the spreadsheet import.
    const living = seen.get(`${p.key}|isLiving`)
    p.isLiving = living ? Boolean(living.value) : !p.death
    if (p.birth && p.death && compareFuzzyDates(p.birth, p.death) === 1) {
      warnings.push(t('tell.diedBeforeBorn', { name: name(p.key) }))
    }
  }
  for (const u of updates.values()) {
    const person = known.get(u.personId)!
    if (person.pending) errors.push(t('tell.pendingPerson', { name: person.displayName }))
    // A death date without a word on "living" means they've died.
    if ('death' in u.data && !('isLiving' in u.data) && person.isLiving) {
      u.data.isLiving = false
      u.changes.push({ field: 'isLiving', from: 'yes', to: 'no' })
    }
  }
  plan.updates = [...updates.values()]
  plan.import.people = [...newPeople.values()]

  // Parent links, checked against the tree as a whole.
  const idOf = (key: string) => plan.existing.get(key)
  const newLinks = new Set<string>()
  proposal.parentLinks.forEach((l, i) => {
    const d = decisions.parentLinks[i]
    if (!d.include) return
    const keys = resolve(l.parent, l.child)
    if (!keys) return
    const [parent, child] = keys as string[]
    if (parent === child) return errors.push(t('tell.ownParent', { name: name(child) }))
    const [pid, cid] = [idOf(parent), idOf(child)]
    if ((pid !== undefined && cid !== undefined && linkExists(family, pid, cid)) || newLinks.has(`${parent}|${child}`)) {
      return warnings.push(t('tell.alreadyParent', { parent: name(parent), child: name(child) }))
    }
    newLinks.add(`${parent}|${child}`)
    plan.import.parentLinks.push({ parentKey: parent, childKey: child, kind: d.kind as ParentKind })
  })

  const pairs = new Set<string>()
  proposal.partnerships.forEach((m, i) => {
    const d = decisions.partnerships[i]
    if (!d.include) return
    const keys = resolve(m.a, m.b)
    if (!keys) return
    const [a, b] = keys as string[]
    if (a === b) return errors.push(t('tell.selfPartner', { name: name(a) }))
    const [aid, bid] = [idOf(a), idOf(b)]
    const pair = [a, b].sort().join('|')
    if ((aid !== undefined && bid !== undefined && partnersExist(family, aid, bid)) || pairs.has(pair)) {
      return warnings.push(t('tell.alreadyPartners', { a: name(a), b: name(b) }))
    }
    pairs.add(pair)
    if (d.order !== null && !(d.order >= 1)) return errors.push(t('tell.badOrder'))
    const date = (value: string) => {
      const parsed = parseFuzzyDateInput(value)
      if (parsed === 'invalid') {
        errors.push(t('tell.badDate', { value }))
        return null
      }
      return parsed
    }
    plan.import.partnerships.push({
      aKey: a,
      bKey: b,
      order: d.order ?? undefined,
      start: date(d.start),
      end: date(d.end),
      endReason: (d.endReason ?? undefined) as PartnershipEnd | undefined,
    })
  })

  checkTree(plan, family, name, t)

  // Stories: memories, or paragraphs for one person's article.
  const articles = new Map<string, string[]>()
  proposal.stories.forEach((s, i) => {
    const d = decisions.stories[i]
    if (!d.include) return
    const keys = resolve(...s.about)
    if (!keys) return
    const subjects = [...new Set(keys as string[])]
    // Who told it is a nicety: an unticked teller just isn't credited.
    const source = s.toldBy ? keyOf.get(s.toldBy) : undefined
    const body = d.text.trim()
    if (!body) return errors.push(t('tell.emptyStory'))
    if (!subjects.length) return errors.push(t('tell.noSubjects'))
    if (d.use === 'article') {
      articles.set(subjects[0], [...(articles.get(subjects[0]) ?? []), ...paragraphsOf(body)])
      return
    }
    const occurredOn = parseFuzzyDateInput(d.occurredOn)
    if (occurredOn === 'invalid') return errors.push(t('tell.badDate', { value: d.occurredOn }))
    plan.entries.push({ subjects, source, title: d.title.trim() || undefined, body, occurredOn })
  })
  for (const [person, paragraphs] of articles) {
    const id = idOf(person)
    if (id !== undefined && family.articles.some((a) => a.personId === id && a.pending)) {
      errors.push(t('tell.pendingArticle', { name: name(person) }))
    }
    plan.articles.push({ person, paragraphs })
  }

  if (skipped) warnings.push(t('tell.skippedNeedsPerson', { count: skipped }))
  plan.records =
    plan.import.people.length +
    plan.import.parentLinks.length +
    plan.import.partnerships.length +
    plan.updates.length +
    plan.entries.length +
    plan.articles.length
  if (!plan.records && !errors.length) errors.push(t('tell.nothingChosen'))
  if (plan.records > MAX_APPLY_RECORDS) {
    errors.push(t('tell.tooMany', { count: plan.records, max: MAX_APPLY_RECORDS }))
  }
  return plan
}

/**
 * The tree checks the spreadsheet import makes, over the whole family plus
 * what this plan adds: nobody their own ancestor, at most two birth parents,
 * and a word when a parent was born after their child.
 */
function checkTree(plan: TellPlan, family: FamilySnapshot, name: (key: string) => string, t: LibTranslator) {
  const keyOfId = (id: number) => `#${id}`
  const births = new Map<string, FuzzyDate | null>()
  for (const p of family.people) births.set(keyOfId(p.id), p.birth)
  for (const p of plan.import.people) births.set(p.key, p.birth)
  for (const u of plan.updates) if (u.data.birth) births.set(keyOfId(u.personId), u.data.birth as FuzzyDate)

  const links = [
    ...family.parentLinks.map((l) => ({ parentId: keyOfId(l.parentId), childId: keyOfId(l.childId), kind: l.kind })),
    ...plan.import.parentLinks.map((l) => ({ parentId: l.parentKey, childId: l.childKey, kind: l.kind })),
  ]
  const graph = buildGraph({
    people: [...births.keys()].map((id) => ({ id, gender: 'unknown' })),
    parentLinks: links.map((l) => ({ ...l, kind: l.kind as ParentKind })),
    partnerships: [],
  })

  const children = new Set(plan.import.parentLinks.map((l) => l.childKey))
  for (const child of children) {
    if (isAncestor(graph, child, child)) plan.errors.push(t('tell.ownAncestor', { name: name(child) }))
    const birthParents = new Set(links.filter((l) => l.childId === child && l.kind === 'biological').map((l) => l.parentId))
    if (birthParents.size > 2) plan.errors.push(t('tell.tooManyParents', { name: name(child) }))
  }
  for (const l of plan.import.parentLinks) {
    if (compareFuzzyDates(births.get(l.parentKey), births.get(l.childKey)) === 1) {
      plan.warnings.push(t('tell.parentYounger', { parent: name(l.parentKey), child: name(l.childKey) }))
    }
  }
}

/** Blank-line separated paragraphs. */
export const paragraphsOf = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)

/** A Lexical paragraph holding plain text. */
function paragraph(text: string) {
  return {
    type: 'paragraph',
    version: 1,
    direction: 'ltr',
    format: '',
    indent: 0,
    textFormat: 0,
    textStyle: '',
    children: [{ type: 'text', version: 1, text, format: 0, detail: 0, mode: 'normal', style: '' }],
  }
}

/** An article body with these paragraphs added at the end (or a new body). */
export function appendParagraphs(body: unknown, paragraphs: string[]) {
  const existing = body as { root?: { children?: unknown[] } } | null | undefined
  const root: { children?: unknown[] } & Record<string, unknown> = existing?.root ?? {
    type: 'root',
    version: 1,
    direction: 'ltr',
    format: '',
    indent: 0,
    children: [],
  }
  return { ...existing, root: { ...root, children: [...(root.children ?? []), ...paragraphs.map(paragraph)] } }
}
