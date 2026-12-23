import { compareFuzzyDates } from '@/lib/family/fuzzyDate'
import { areSiblings, buildGraph, isAncestor, type FamilyGraph } from '@/lib/family/graph'
import { refId, toFuzzyDate } from '@/lib/family/load'
import type { FuzzyDate, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'
import type { ModeratedSlug } from '@/lib/moderation'
import type { LibTranslator } from '@/lib/translator'
import type { Person } from '@/payload-types'

/**
 * Merging two records of the same person (docs/spec.md §7, "Merge two
 * people"). This file is the pure part: which value of each field to keep,
 * and what has to move from the duplicate to the person who stays, checked
 * against the whole family so a merge can't make an impossible tree. The
 * writing (and putting things back) is in apply.ts.
 */

/** Fields shown side by side, where one value is kept. Nicknames and places lived are combined. */
export const MERGE_FIELDS = [
  'givenName',
  'familyName',
  'displayName',
  'gender',
  'birth',
  'death',
  'isLiving',
  'birthOrder',
  'isPlaceholder',
  'nativePlace',
  'currentLocation',
  'phone',
  'email',
  'address',
  'occupation',
  'education',
  'nakshatram',
  'rasi',
  'photo',
] as const
export type MergeField = (typeof MERGE_FIELDS)[number]

/** `kept` is the record that stays (its page address and history); `removed` is deleted. */
export type Side = 'kept' | 'removed'
export const ARTICLE_CHOICES = ['append', 'kept', 'removed'] as const
export type ArticleChoice = (typeof ARTICLE_CHOICES)[number]

/** Most writes one merge makes: a Worker request may run about 1,000 D1 queries (see spec §11). */
export const MAX_MERGE_WRITES = 50

export type MergePerson = Pick<Person, 'id' | 'givenName'> &
  Partial<
    Pick<
      Person,
      | 'displayName'
      | 'familyName'
      | 'nicknames'
      | 'gender'
      | 'birth'
      | 'death'
      | 'isLiving'
      | 'birthOrder'
      | 'isPlaceholder'
      | 'nativePlace'
      | 'currentLocation'
      | 'placesLived'
      | 'phone'
      | 'email'
      | 'address'
      | 'occupation'
      | 'education'
      | 'nakshatram'
      | 'rasi'
      | 'photo'
      | 'slug'
      | 'importSource'
      | 'importKey'
      | 'importedValues'
    >
  >

export interface LinkRow {
  id: number
  parent: number
  child: number
  kind: ParentKind
}

type DateValue = Person['birth']

export interface PartnershipRow {
  id: number
  a: number
  b: number
  order?: number | null
  start?: DateValue
  end?: DateValue
  endReason?: PartnershipEnd | null
}

/** Everything a merge looks at, loaded by apply.ts (or built by hand in tests). */
export interface MergeContext {
  kept: MergePerson
  removed: MergePerson
  /** Everyone published, for names and the tree checks. */
  people: { id: number; name: string; gender: Gender }[]
  /** Every published parent link and partnership in the family. */
  parentLinks: LinkRow[]
  partnerships: PartnershipRow[]
  /** Memories, news and photos that name the duplicate. */
  entries: { id: number; subjects: number[]; sourcePerson: number | null }[]
  /** The two people's articles, if they have one. */
  articles: { id: number; person: number }[]
  /** Discussion messages on the duplicate's page. */
  messages: number[]
  /** Accounts that are, or asked to be, either person. */
  accounts: { id: number; email: string; person: number | null; requestedPerson: number | null }[]
  /** Tell the wiki submissions that mention the duplicate. */
  submissions: { id: number; about: number[]; toldBy: number | null; proposal?: unknown; applied?: unknown }[]
  /** Changes waiting for review that involve either person. */
  pending: { collection: ModeratedSlug; id: string; title?: string }[]
}

export interface MergeChoices {
  /** Which side's value to keep, per field; missing fields take the default. */
  fields?: Partial<Record<MergeField, Side>>
  article?: ArticleChoice
}

export interface FieldRow {
  field: MergeField
  kept: unknown
  removed: unknown
  /** The suggested side: the fuller or more precise value. */
  suggested: Side
  /** The side that will be kept: the suggestion unless the admin chose. */
  pick: Side
  differs: boolean
  /** Both can't be true: different birth years, genders, native places… */
  conflict: boolean
}

export interface MergePlan {
  errors: string[]
  warnings: string[]
  fields: FieldRow[]
  /** What changes on the kept person's record. */
  data: Record<string, unknown>
  /** The duplicate's parent links that the kept person already has. */
  dropLinks: LinkRow[]
  /** The duplicate's other parent links, moved to the kept person. */
  links: { id: number; field: 'parent' | 'child' }[]
  /** Partnerships both had with the same person: the duplicate's goes, after filling gaps in the other. */
  dropPartnerships: { row: PartnershipRow; into: number; fill: Record<string, unknown> }[]
  partnerships: { id: number; field: 'personA' | 'personB' }[]
  entries: { id: number; subjects: number[]; sourcePerson: number | null }[]
  article:
    | { kind: 'none' }
    | { kind: 'move'; id: number }
    | { kind: 'both'; keptId: number; removedId: number; choice: ArticleChoice }
  messages: number[]
  accounts: { id: number; data: { person?: number; requestedPerson?: number | null } }[]
  submissions: { id: number; data: { about?: number[]; toldBy?: number; proposal?: unknown; applied?: unknown } }[]
  /** Records written, counting the kept person's update and the delete. */
  writes: number
}

// ---------- Fields ----------

const PRECISION = { decade: 1, year: 2, month: 3, day: 4 } as const

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** A field's value in a form that compares reliably. */
export function fieldValue(field: MergeField, p: MergePerson): unknown {
  switch (field) {
    case 'birth':
    case 'death': {
      const d = toFuzzyDate(p[field])
      return d ? { value: d.value, precision: d.precision, circa: Boolean(d.circa) } : null
    }
    case 'photo':
      return p.photo == null ? null : Number(refId(p.photo))
    case 'gender':
      return p.gender ?? 'unknown'
    case 'isLiving':
      return p.isLiving !== false
    case 'isPlaceholder':
      return Boolean(p.isPlaceholder)
    case 'birthOrder':
      return p.birthOrder ?? null
    default:
      return text(p[field])
  }
}

const blank = (field: MergeField, v: unknown) => v == null || (field === 'gender' && v === 'unknown')

/**
 * Which value to suggest keeping: whichever is filled in, the more precise
 * date, the fuller text ("Ravi Kumar" over "Ravi"), "no longer living" over
 * the default "living", a real person over a placeholder. Ties go to the
 * person who stays.
 */
export function suggest(field: MergeField, kept: unknown, removed: unknown): Pick<FieldRow, 'suggested' | 'differs' | 'conflict'> {
  if (JSON.stringify(kept) === JSON.stringify(removed)) return { suggested: 'kept', differs: false, conflict: false }
  if (field === 'isLiving' || field === 'isPlaceholder') {
    // Someone recorded a death, or a name: that's the fact; the other is a default.
    return { suggested: kept === false ? 'kept' : 'removed', differs: true, conflict: false }
  }
  const [emptyK, emptyR] = [blank(field, kept), blank(field, removed)]
  if (emptyK || emptyR) {
    return { suggested: emptyK && !emptyR ? 'removed' : 'kept', differs: !(emptyK && emptyR), conflict: false }
  }
  switch (field) {
    case 'birth':
    case 'death': {
      const [a, b] = [kept as FuzzyDate, removed as FuzzyDate]
      const rank = (d: FuzzyDate) => PRECISION[d.precision] * 2 + (d.circa ? 0 : 1)
      // 1958 and 12 Apr 1958 agree; 1958 and 1962 can't both be right.
      return { suggested: rank(b) > rank(a) ? 'removed' : 'kept', differs: true, conflict: compareFuzzyDates(a, b) !== undefined }
    }
    case 'photo':
      return { suggested: 'kept', differs: true, conflict: false }
    case 'gender':
    case 'birthOrder':
    case 'nakshatram':
    case 'rasi':
      return { suggested: 'kept', differs: true, conflict: true }
    default: {
      const [a, b] = [String(kept), String(removed)]
      const [la, lb] = [a.toLowerCase(), b.toLowerCase()]
      // "Ravi" and "Ravi Kumar" agree (keep the fuller); "Madurai" and "Chennai" don't.
      return { suggested: b.length > a.length ? 'removed' : 'kept', differs: true, conflict: !la.includes(lb) && !lb.includes(la) }
    }
  }
}

/** The side-by-side comparison, with the admin's choices applied. */
export function compareFields(kept: MergePerson, removed: MergePerson, choices: MergeChoices['fields'] = {}): FieldRow[] {
  return MERGE_FIELDS.map((field) => {
    const [k, r] = [fieldValue(field, kept), fieldValue(field, removed)]
    const s = suggest(field, k, r)
    return { field, kept: k, removed: r, ...s, pick: s.differs ? (choices[field] ?? s.suggested) : 'kept' }
  })
}

/** Back into what Payload stores. */
function storable(field: MergeField, value: unknown): unknown {
  if (field === 'birth' || field === 'death') return value ?? { value: null, precision: null, circa: false }
  return value
}

const unionBy = <T>(a: T[], b: T[], key: (x: T) => string) => {
  const seen = new Set(a.map(key))
  return [...a, ...b.filter((x) => !seen.has(key(x)) && seen.add(key(x)))]
}

/** Both people's nicknames, the kept person's first, without repeats. */
export function unionNicknames(kept: MergePerson, removed: MergePerson): string[] {
  const names = (p: MergePerson) => (p.nicknames ?? []).map((n) => n.name.trim()).filter(Boolean)
  return unionBy(names(kept), names(removed), (n) => n.toLowerCase())
}

const placesOf = (p: MergePerson) =>
  (p.placesLived ?? []).map((pl) => ({ place: pl.place, years: pl.years ?? null })).filter((pl) => pl.place?.trim())

/** The kept person's record after the merge: only what changes. */
export function mergedData(kept: MergePerson, removed: MergePerson, rows: FieldRow[]): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const row of rows) {
    if (row.pick === 'removed' && row.differs) data[row.field] = storable(row.field, row.removed)
  }
  const nicknames = unionNicknames(kept, removed)
  if (nicknames.length !== (kept.nicknames ?? []).length) data.nicknames = nicknames.map((name) => ({ name }))
  const places = unionBy(placesOf(kept), placesOf(removed), (p) => p.place.trim().toLowerCase())
  if (places.length !== placesOf(kept).length) data.placesLived = places
  return data
}

// ---------- Article ----------

const textNode = (text: string) => ({ type: 'text', version: 1, text, format: 0, detail: 0, mode: 'normal', style: '' })

type Body = { root?: { children?: unknown[] } & Record<string, unknown> } | null | undefined

/** The kept article with the duplicate's text after it, under a heading naming where it came from. */
export function appendArticle(kept: unknown, removed: unknown, heading: string) {
  const [k, r] = [kept as Body, removed as Body]
  const extra = r?.root?.children ?? []
  if (!extra.length) return kept
  const root = k?.root ?? { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0, children: [] }
  const title = { type: 'heading', tag: 'h2', version: 1, direction: 'ltr', format: '', indent: 0, children: [textNode(heading)] }
  return { ...k, root: { ...root, children: [...(root.children ?? []), title, ...extra] } }
}

// ---------- The plan ----------

/**
 * What a merge would do, and whether it may. Refuses (errors) anything that
 * would make an impossible tree — the two being parent and child or
 * partners, someone their own ancestor, three birth parents or two birth
 * mothers, partners who'd be siblings — and anything that would bury a
 * change waiting for review. Problems the family already had are left to
 * What's missing; only new ones stop a merge.
 */
export function planMerge(ctx: MergeContext, choices: MergeChoices, t: LibTranslator): MergePlan {
  const { kept, removed } = ctx
  const [K, R] = [kept.id, removed.id]
  const names = new Map(ctx.people.map((p) => [p.id, p.name]))
  names.set(K, kept.displayName || kept.givenName)
  names.set(R, removed.displayName || removed.givenName)
  const name = (id: number) => names.get(id) ?? `#${id}`
  const sub = (id: number) => (id === R ? K : id)

  const fields = compareFields(kept, removed, choices.fields)
  const plan: MergePlan = {
    errors: [],
    warnings: [],
    fields,
    data: mergedData(kept, removed, fields),
    dropLinks: [],
    links: [],
    dropPartnerships: [],
    partnerships: [],
    entries: [],
    article: { kind: 'none' },
    messages: ctx.messages,
    accounts: [],
    submissions: [],
    writes: 0,
  }
  const [keptName, removedName] = [name(K), name(R)]

  if (K === R) {
    plan.errors.push(t('merge.samePerson'))
    return plan
  }

  // ---- Where a re-import finds them ----
  // An imported person is found again by their sheet's name and their key in
  // it (src/lib/import/diff.ts). If only the duplicate has those, they move
  // with the remembered sheet values to the person who stays; otherwise the
  // next import of that sheet would find nobody for the row and add the
  // duplicate back. (Undo puts them back like any other field.) A record
  // holds one identity, so where both were imported the duplicate's is lost.
  if (removed.importSource && removed.importKey) {
    if (!kept.importSource && !kept.importKey) {
      plan.data.importSource = removed.importSource
      plan.data.importKey = removed.importKey
      plan.data.importedValues = removed.importedValues ?? null
    } else if (kept.importSource !== removed.importSource || kept.importKey !== removed.importKey) {
      plan.warnings.push(
        t('merge.importedTwice', {
          removed: removedName,
          kept: keptName,
          sheet: removed.importSource,
          key: removed.importKey,
          keptSheet: kept.importSource ?? '',
        }),
      )
    }
  }
  if (ctx.pending.length) {
    const titles = [...new Set(ctx.pending.map((c) => c.title ?? t('moderation.untitled')))]
    plan.errors.push(t('merge.pending', { count: ctx.pending.length, changes: titles.slice(0, 6).join(', ') }))
  }

  // ---- Parent links ----
  const links = ctx.parentLinks
  const keptParents = new Map(links.filter((l) => l.child === K).map((l) => [l.parent, l]))
  const keptChildren = new Map(links.filter((l) => l.parent === K).map((l) => [l.child, l]))
  for (const l of links) {
    if ((l.parent === K && l.child === R) || (l.parent === R && l.child === K)) {
      const [parent, child] = [name(l.parent), name(l.child)]
      plan.errors.push(t('merge.parentAndChild', { parent, child }))
      continue
    }
    if (l.child === R) {
      const twin = keptParents.get(l.parent)
      if (twin) {
        plan.dropLinks.push(l)
        if (twin.kind !== l.kind) plan.warnings.push(t('merge.linkKindDiffers', { parent: name(l.parent), name: keptName, kept: twin.kind, removed: l.kind }))
      } else plan.links.push({ id: l.id, field: 'child' })
    } else if (l.parent === R) {
      const twin = keptChildren.get(l.child)
      if (twin) {
        plan.dropLinks.push(l)
        if (twin.kind !== l.kind) plan.warnings.push(t('merge.linkKindDiffers', { parent: keptName, name: name(l.child), kept: twin.kind, removed: l.kind }))
      } else plan.links.push({ id: l.id, field: 'parent' })
    }
  }

  // ---- Partnerships ----
  const partnerOf = (p: PartnershipRow, id: number) => (p.a === id ? p.b : p.a)
  const keptPartnerships = new Map(ctx.partnerships.filter((p) => p.a === K || p.b === K).map((p) => [partnerOf(p, K), p]))
  for (const p of ctx.partnerships) {
    if (p.a !== R && p.b !== R) continue
    const other = partnerOf(p, R)
    if (other === K) {
      plan.errors.push(t('merge.partners', { a: keptName, b: removedName }))
      continue
    }
    const twin = keptPartnerships.get(other)
    if (!twin) {
      plan.partnerships.push({ id: p.id, field: p.a === R ? 'personA' : 'personB' })
      continue
    }
    // Both were recorded as married to the same person: one partnership, gaps filled from the other.
    const fill: Record<string, unknown> = {}
    let differs = false
    for (const field of ['order', 'start', 'end', 'endReason'] as const) {
      const [mine, theirs] = field === 'start' || field === 'end' ? [toFuzzyDate(twin[field]), toFuzzyDate(p[field])] : [twin[field], p[field]]
      if (theirs == null) continue
      if (mine == null) fill[field] = p[field]
      else if (JSON.stringify(mine) !== JSON.stringify(theirs)) differs = true
    }
    if (differs) plan.warnings.push(t('merge.partnershipDiffers', { name: keptName, partner: name(other) }))
    plan.dropPartnerships.push({ row: p, into: twin.id, fill })
  }

  // ---- The tree afterwards ----
  const gender = new Map(ctx.people.map((p) => [p.id, p.gender]))
  const pickedGender = fields.find((f) => f.field === 'gender')!
  gender.set(K, (pickedGender.pick === 'kept' ? pickedGender.kept : pickedGender.removed) as Gender)
  const before = graphOf(ctx, (id) => id)
  const after = graphOf(ctx, sub, R)
  if (!plan.errors.length) checkTree(plan, ctx, before, after, gender, name, t)

  // ---- Everything else that names the duplicate ----
  for (const e of ctx.entries) {
    const subjects = [...new Set(e.subjects.map(sub))]
    const sourcePerson = e.sourcePerson == null ? null : sub(e.sourcePerson)
    if (JSON.stringify(subjects) !== JSON.stringify(e.subjects) || sourcePerson !== e.sourcePerson) {
      plan.entries.push({ id: e.id, subjects, sourcePerson })
    }
  }

  const keptArticle = ctx.articles.find((a) => a.person === K)
  const removedArticle = ctx.articles.find((a) => a.person === R)
  if (removedArticle && keptArticle) {
    plan.article = { kind: 'both', keptId: keptArticle.id, removedId: removedArticle.id, choice: choices.article ?? 'append' }
  } else if (removedArticle) plan.article = { kind: 'move', id: removedArticle.id }

  const keptAccount = ctx.accounts.find((a) => a.person === K)
  for (const a of ctx.accounts) {
    if (a.person === R && keptAccount && keptAccount.id !== a.id) {
      plan.errors.push(t('merge.twoAccounts', { a: keptAccount.email, b: a.email, kept: keptName, removed: removedName }))
      continue
    }
    const data: { person?: number; requestedPerson?: number | null } = {}
    const person = a.person == null ? null : sub(a.person)
    if (person !== a.person) data.person = person!
    if (a.requestedPerson === R) {
      // Asking to be someone they already are is no longer a question.
      data.requestedPerson = person === K ? null : K
      const owner = keptAccount ?? ctx.accounts.find((x) => x.person === R && x.id !== a.id)
      if (data.requestedPerson && owner) {
        plan.warnings.push(t('merge.claimTaken', { email: a.email, name: keptName, owner: owner.email }))
      }
    }
    if (Object.keys(data).length) plan.accounts.push({ id: a.id, data })
  }

  for (const s of ctx.submissions) {
    const data: MergePlan['submissions'][number]['data'] = {}
    const about = [...new Set(s.about.map(sub))]
    if (JSON.stringify(about) !== JSON.stringify(s.about)) data.about = about
    if (s.toldBy === R) data.toldBy = K
    const proposal = repointProposal(s.proposal, R, K)
    if (proposal !== s.proposal) data.proposal = proposal
    const applied = repointApplied(s.applied, R, K)
    if (applied !== s.applied) data.applied = applied
    if (Object.keys(data).length) plan.submissions.push({ id: s.id, data })
  }

  plan.writes =
    plan.dropLinks.length +
    plan.links.length +
    plan.dropPartnerships.reduce((n, d) => n + (Object.keys(d.fill).length ? 2 : 1), 0) +
    plan.partnerships.length +
    plan.entries.length +
    { none: 0, move: 1, both: 2 }[plan.article.kind] +
    plan.messages.length +
    plan.accounts.length +
    plan.submissions.length +
    2
  if (plan.writes > MAX_MERGE_WRITES) {
    plan.errors.push(t('merge.tooMany', { count: plan.writes, max: MAX_MERGE_WRITES, name: removedName }))
  }
  return plan
}

/** The family graph, with ids passed through `map` (the duplicate becomes the kept person) and `drop` left out. */
function graphOf(ctx: MergeContext, map: (id: number) => number, drop?: number): FamilyGraph {
  const people = [...ctx.people, ctx.kept, ctx.removed]
    .filter((p) => p.id !== drop)
    .map((p) => ({ id: String(p.id), gender: 'unknown' as Gender }))
  return buildGraph({
    people: [...new Map(people.map((p) => [p.id, p])).values()],
    parentLinks: ctx.parentLinks
      .map((l) => ({ parentId: String(map(l.parent)), childId: String(map(l.child)), kind: l.kind }))
      .filter((l) => l.parentId !== l.childId),
    partnerships: ctx.partnerships.map((p) => ({ aId: String(map(p.a)), bId: String(map(p.b)) })),
  })
}

/** Refuse a merge that makes the tree impossible in a way it wasn't before. */
function checkTree(
  plan: MergePlan,
  ctx: MergeContext,
  before: FamilyGraph,
  after: FamilyGraph,
  gender: Map<number, Gender>,
  name: (id: number) => string,
  t: LibTranslator,
) {
  const [K, R] = [ctx.kept.id, ctx.removed.id]
  const [k, r] = [String(K), String(R)]

  // Nobody can be their own ancestor (other loops in the graph are fine).
  if (isAncestor(after, k, k) && !isAncestor(before, k, k) && !isAncestor(before, r, r)) {
    const [kept, removed] = [name(K), name(R)]
    plan.errors.push(
      isAncestor(before, r, k)
        ? t('merge.ancestor', { removed, kept, relation: 'ancestor' })
        : isAncestor(before, k, r)
          ? t('merge.ancestor', { removed, kept, relation: 'descendant' })
          : t('merge.ownAncestor', { name: kept }),
    )
  }

  // Birth parents: at most two, not two of the same (known) gender.
  const birthParents = (graphLinks: LinkRow[], child: number, map: (id: number) => number) => [
    ...new Set(graphLinks.filter((l) => l.kind === 'biological' && map(l.child) === child).map((l) => map(l.parent))),
  ]
  // Genders before the merge: the kept person's may change with it.
  const original = new Map([...ctx.people.map((p) => [p.id, p.gender] as const), [K, ctx.kept.gender ?? 'unknown'], [R, ctx.removed.gender ?? 'unknown']])
  const problem = (parents: number[], genders: Map<number, Gender>) => {
    if (parents.length > 2) return 'many'
    const [a, b] = parents.map((p) => genders.get(p) ?? 'unknown')
    return parents.length === 2 && a === b && a !== 'unknown' ? a : undefined
  }
  const sub = (id: number) => (id === R ? K : id)
  const same = (id: number) => id
  const children = new Set([K, ...ctx.parentLinks.filter((l) => l.parent === R || l.parent === K).map((l) => l.child)])
  for (const child of children) {
    if (child === R) continue
    const parents = birthParents(ctx.parentLinks, child, sub)
    const now = problem(parents, gender)
    if (!now) continue
    const was = (id: number) => problem(birthParents(ctx.parentLinks, id, same), original)
    if (child === K ? was(K) || was(R) : was(child)) continue
    const list = parents.map(name)
    plan.errors.push(
      now === 'many'
        ? t('merge.tooManyParents', { name: name(child), count: list.length, parents: list.join(', ') })
        : t('merge.sameGenderParents', { name: name(child), gender: now, parents: list.join(', ') }),
    )
  }

  // A partnership between two people who'd also be siblings, or parent and child.
  const close = (g: FamilyGraph, a: string, b: string) => areSiblings(g, a, b) || isAncestor(g, a, b) || isAncestor(g, b, a)
  const wasProblem = (id: string, partner: string) => !!before.partners.get(id)?.includes(partner) && close(before, id, partner)
  for (const partner of after.partners.get(k) ?? []) {
    if (close(after, k, partner) && !wasProblem(k, partner) && !wasProblem(r, partner)) {
      plan.errors.push(t('merge.partnerLinkClash', { name: name(K), partner: name(Number(partner)) }))
    }
  }
}

/** A Tell the wiki proposal with its matches to the duplicate pointed at the kept person. */
export function repointProposal(proposal: unknown, from: number, to: number): unknown {
  const p = proposal as { people?: { existingId?: number | null }[] } | null | undefined
  if (!p?.people?.some((x) => x.existingId === from)) return proposal
  return { ...p, people: p.people.map((x) => (x.existingId === from ? { ...x, existingId: to } : x)) }
}

/** An applied submission's record of what it changed, so its Undo restores the kept person. */
export function repointApplied(applied: unknown, from: number, to: number): unknown {
  const a = applied as { updated?: { collection: string; id: number }[] } | null | undefined
  if (!a?.updated?.some((u) => u.collection === 'people' && u.id === from)) return applied
  return { ...a, updated: a.updated.map((u) => (u.collection === 'people' && u.id === from ? { ...u, id: to } : u)) }
}
