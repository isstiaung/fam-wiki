import { distance } from 'fastest-levenshtein'

import { compareFuzzyDates, dateRange } from './fuzzyDate'
import { areSiblings, buildGraph, compareAge, isAncestor, siblingsOf, type FamilyGraph } from './graph'
import { labelForPath } from './kinship'
import type { Step } from './kinship/paths'
import { LANGUAGES, type Language, type TermTable } from './kinship/terms'
import type { FamilyData, FuzzyDate } from './types'

/**
 * "What's missing": the gaps and doubtful records across the family, so the
 * owner knows what to ask the grandparents before everyone else sees the wiki.
 *
 * Everything here is one pass over the loaded family (load.ts, graph.ts) —
 * no query per person — so it stays fast for a few thousand people.
 */

/** Things to find out, roughly in the order worth asking. */
export const QUESTION_KINDS = ['ageOrder', 'birth', 'death', 'parents', 'placeholder', 'gender', 'nativePlace'] as const
/** Records that contradict themselves or each other. */
export const WARNING_KINDS = [
  'duplicate',
  'deathBeforeBirth',
  'childBeforeParent',
  'youngParent',
  'partnerLinkClash',
  'ownAncestor',
  'livingWithDeath',
  'veryOld',
] as const
/** What makes a page feel finished. */
export const PAGE_KINDS = ['photo', 'article', 'memories'] as const

export type IssueKind =
  | (typeof QUESTION_KINDS)[number]
  | (typeof WARNING_KINDS)[number]
  | (typeof PAGE_KINDS)[number]

export const ISSUE_KINDS: IssueKind[] = [...QUESTION_KINDS, ...WARNING_KINDS, ...PAGE_KINDS]

/** What a member is shown about their close family: gentle gaps they can help fill, no warnings. */
export const MEMBER_KINDS: IssueKind[] = ['ageOrder', 'birth', 'death', 'nativePlace', 'photo', 'article', 'memories']

/** What we know about each person beyond the graph. */
export interface PersonFacts {
  id: string
  /** The given name, for spotting duplicates. */
  name: string
  isPlaceholder: boolean
  isLiving: boolean
  death: FuzzyDate | null
  hasNativePlace: boolean
  hasPhoto: boolean
  hasArticle: boolean
  memories: number
}

export interface Issue {
  kind: IssueKind
  person: string
  /** The other person involved: who they're compared with, the parent, partner or likely duplicate. */
  other?: string
  /** ageOrder: everyone else the same answer settles, besides `other`. */
  alsoThan?: string[]
  /** birth: only the decade is known. */
  decadeOnly?: boolean
  /** ageOrder: one relationship word the answer settles, e.g. what Arjun calls Mani. */
  example?: { viewer: string; target: string; native: string; latin?: string }
  /** ageOrder: how many relationship words (viewer → relative) the answer settles. */
  settles?: number
  /** veryOld: their age now, at least. */
  years?: number
}

export interface Summary {
  people: number
  birthYear: number
  photo: number
  article: number
  memories: number
  nativePlace: number
}

export interface GapReport {
  summary: Summary
  /** Issues by kind, most worth fixing first. Kinds with nothing to fix are empty. */
  groups: Record<IssueKind, Issue[]>
}

export interface GapOptions {
  /** Only report on these people (a branch, or a member's close family). Defaults to everyone. */
  scope?: Set<string>
  kinds?: IssueKind[]
  /** The viewer's own person: their nearest generations come first. */
  viewer?: string
  /** Languages whose words may depend on who is older; the first is used for examples. */
  languages?: readonly Language[]
  overrides?: Partial<Record<Language, TermTable>>
  /** For "probably not living"; injectable for tests. */
  now?: Date
}

const YOUNGEST_PARENT = 12
const OLDEST_LIVING = 110

const year = (date: number) => Math.floor(date / 10000)

/**
 * How many generations below the oldest of their connected family each person
 * is (0 = the oldest generation). Partners and siblings share a generation.
 * Where the graph has a loop, two routes to one person can disagree by a
 * generation; the first reading wins.
 */
export function generations(graph: FamilyGraph): { generation: Map<string, number>; family: Map<string, string> } {
  const gen = new Map<string, number>()
  /** Which connected family each person belongs to, named by its first member. */
  const family = new Map<string, string>()
  for (const start of graph.people.keys()) {
    if (gen.has(start)) continue
    const component = [start]
    gen.set(start, 0)
    for (let i = 0; i < component.length; i++) {
      const id = component[i]
      const g = gen.get(id)!
      const visit = (next: string, value: number) => {
        if (gen.has(next)) return
        gen.set(next, value)
        component.push(next)
      }
      for (const p of graph.parents.get(id) ?? []) visit(p, g - 1)
      for (const c of graph.children.get(id) ?? []) visit(c, g + 1)
      for (const p of graph.partners.get(id) ?? []) visit(p, g)
    }
    const top = Math.min(...component.map((id) => gen.get(id)!))
    for (const id of component) {
      gen.set(id, gen.get(id)! - top)
      family.set(id, start)
    }
  }
  return { generation: gen, family }
}

/** `id`, their partners, all their descendants and the descendants' partners: "Kumar's family". */
export function branchOf(graph: FamilyGraph, id: string): Set<string> {
  const branch = new Set<string>()
  const line = new Set([id])
  const queue = [id]
  for (let i = 0; i < queue.length; i++) {
    for (const child of graph.children.get(queue[i]) ?? []) {
      if (!line.has(child)) {
        line.add(child)
        queue.push(child)
      }
    }
  }
  for (const person of line) {
    branch.add(person)
    for (const partner of graph.partners.get(person) ?? []) branch.add(partner)
  }
  return branch
}

/** Everyone within two steps of `id`: grandparents, parents' siblings, siblings' children, in-laws… */
export function closeFamilyOf(graph: FamilyGraph, id: string): Set<string> {
  const near = (p: string) => [
    ...(graph.parents.get(p) ?? []),
    ...(graph.children.get(p) ?? []),
    ...(graph.partners.get(p) ?? []),
    ...siblingsOf(graph, p),
  ]
  const result = new Set([id])
  for (const a of near(id)) {
    result.add(a)
    for (const b of near(a)) result.add(b)
  }
  return result
}

/**
 * A rough sound-alike key for a romanised Indian name, so "Lakshmi", "Laxmi"
 * and "Lakshmy" match. Names in other scripts are only lowercased.
 */
export function nameKey(name: string): string {
  const latin = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '')
  // Vowel signs in Indic scripts are combining marks: keep them.
  if (!/^[a-z]+$/.test(latin)) return name.toLowerCase().replace(/[^\p{L}\p{M}]/gu, '')
  return latin
    .replace(/ksh|x/g, 'ks')
    .replace(/([kgcjtdpbs])h/g, '$1')
    .replace(/w/g, 'v')
    .replace(/z/g, 's')
    .replace(/ee|y$/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/(.)\1+/g, '$1')
}

const PLACEHOLDER_NAMES = new Set(['unknown', 'nameunknown', 'unnamed', 'notknown'])

/** "Name unknown" and the placeholder flag both mean we know someone's place but not their name. */
export const isPlaceholderPerson = (facts: PersonFacts) =>
  facts.isPlaceholder || PLACEHOLDER_NAMES.has(facts.name.toLowerCase().replace(/[^a-z]/g, ''))

/** Whether two possibly-approximate birth dates could be the same, within a year either way. */
function birthsAgree(ra: [number, number] | null, rb: [number, number] | null): 'same' | 'different' | 'unknown' {
  if (!ra || !rb) return 'unknown'
  return ra[0] - 10000 <= rb[1] && rb[0] - 10000 <= ra[1] ? 'same' : 'different'
}

/** Sibling steps whose relative age is unknown, or a same-generation end whose age vs the viewer is. */
function ageMatters(graph: FamilyGraph, viewer: string, path: Step[]): boolean {
  let prev = viewer
  let generation = 0
  for (const step of path) {
    if (step.kind === 'sibling' && !compareAge(graph, step.to, prev)) return true
    generation += step.kind === 'parent' ? 1 : step.kind === 'child' ? -1 : 0
    prev = step.to
  }
  return path.length > 1 && generation === 0 && !compareAge(graph, prev, viewer)
}

/**
 * Every short path from `viewer` where a kinship word can hinge on who is
 * older: siblings, parents' and grandparents' siblings and their partners,
 * partners' siblings, siblings' partners, and first cousins.
 */
function agePaths(graph: FamilyGraph, viewer: string): Step[][] {
  const parents = graph.parents.get(viewer) ?? []
  const partners = graph.partners.get(viewer) ?? []
  const siblings = siblingsOf(graph, viewer)
  const step = (kind: Step['kind'], to: string): Step => ({ kind, to })
  const paths: Step[][] = []

  for (const b of siblings) {
    paths.push([step('sibling', b)])
    for (const w of graph.partners.get(b) ?? []) paths.push([step('sibling', b), step('partner', w)])
  }
  for (const w of partners) for (const b of siblingsOf(graph, w)) paths.push([step('partner', w), step('sibling', b)])
  for (const p of parents) {
    for (const q of siblingsOf(graph, p)) {
      paths.push([step('parent', p), step('sibling', q)])
      for (const r of graph.partners.get(q) ?? []) paths.push([step('parent', p), step('sibling', q), step('partner', r)])
      for (const c of graph.children.get(q) ?? []) paths.push([step('parent', p), step('sibling', q), step('child', c)])
    }
    for (const g of graph.parents.get(p) ?? []) {
      for (const q of siblingsOf(graph, g)) paths.push([step('parent', p), step('parent', g), step('sibling', q)])
    }
  }

  // In a graph with loops a path can come back to someone already on it, or
  // land on the viewer, a parent or a sibling after its first step; drop those.
  const close = new Set([viewer, ...parents, ...siblings])
  return paths.filter((path) => {
    const nodes = path.map((s) => s.to)
    return new Set(nodes).size === nodes.length && !nodes.some((n, i) => i > 0 && close.has(n))
  })
}

/**
 * "Is Mani older or younger than Kumar?" — the pairs of people whose relative
 * age decides a relationship word somewhere in the family, in any language,
 * grouped by the person whose age we don't know.
 */
function ageQuestions(
  graph: FamilyGraph,
  viewers: Iterable<string>,
  languages: readonly Language[],
  overrides: GapOptions['overrides'],
  preferredViewer?: string,
): Issue[] {
  type Pair = { person: string; than: string; settles: Set<string>; example?: Issue['example'] }
  const pairs = new Map<string, Pair>()
  const known = (id: string) => {
    const p = graph.people.get(id)
    return p?.birth != null || p?.birthOrder != null
  }

  for (const viewer of viewers) {
    for (const path of agePaths(graph, viewer)) {
      if (!ageMatters(graph, viewer, path)) continue
      for (const language of languages) {
        const { ageUnknown, native, latin } = labelForPath(graph, viewer, path, language, overrides)
        if (!ageUnknown) continue
        // Ask about the one whose age we don't know.
        let { person, than } = ageUnknown
        if (known(person) && !known(than)) [person, than] = [than, person]
        const key = person < than ? `${person}|${than}` : `${than}|${person}`
        let pair = pairs.get(key)
        if (!pair) pairs.set(key, (pair = { person, than, settles: new Set() }))
        const target = path[path.length - 1].to
        pair.settles.add(`${viewer}>${target}`)
        // An example from the viewer's own point of view reads best.
        if (!pair.example || viewer === preferredViewer) pair.example = { viewer, target, native, latin }
        break
      }
    }
  }

  // One question per person: the comparison that settles most words leads.
  const byPerson = new Map<string, Pair[]>()
  for (const pair of pairs.values()) byPerson.set(pair.person, [...(byPerson.get(pair.person) ?? []), pair])
  return [...byPerson.values()].map((list) => {
    list.sort((a, b) => b.settles.size - a.settles.size)
    const [lead, ...rest] = list
    return {
      kind: 'ageOrder' as const,
      person: lead.person,
      other: lead.than,
      alsoThan: rest.map((p) => p.than),
      example: lead.example,
      settles: new Set(list.flatMap((p) => [...p.settles])).size,
    }
  })
}

/** Pairs that may be the same person entered twice. */
function duplicates(graph: FamilyGraph, facts: Map<string, PersonFacts>, people: string[]): [string, string][] {
  const found = new Map<string, [string, string]>()
  const real = people.filter((id) => !isPlaceholderPerson(facts.get(id)!))
  const keys = new Map(real.map((id) => [id, nameKey(facts.get(id)!.name)]))
  const births = new Map(
    real.map((id) => {
      const birth = graph.people.get(id)!.birth
      return [id, birth ? dateRange(birth) : null] as const
    }),
  )

  const shares = (a: string[] | undefined, b: string[] | undefined) => (a ?? []).some((x) => (b ?? []).includes(x))
  const linked = (a: string, b: string) =>
    !!(graph.parents.get(a)?.includes(b) || graph.children.get(a)?.includes(b) || graph.partners.get(a)?.includes(b))
  const unconnected = (id: string) => !graph.parents.has(id) && !graph.children.has(id) && !graph.partners.has(id)

  // A common name can fill a big bucket, so the pair check stays cheap.
  const check = (a: string, b: string, similar: boolean) => {
    const born = birthsAgree(births.get(a)!, births.get(b)!)
    // Born years apart, or partners, or parent and child: clearly two people.
    if (born === 'different' || linked(a, b)) return

    const sharedFamily =
      shares(graph.parents.get(a), graph.parents.get(b)) ||
      shares(graph.partners.get(a), graph.partners.get(b)) ||
      shares(graph.children.get(a), graph.children.get(b))
    // Cousins named after the same grandparent are common: two people with
    // different recorded parents aren't duplicates just for sharing a year.
    const bothHaveParents = graph.parents.has(a) && graph.parents.has(b)
    const likely =
      sharedFamily || (!similar && ((born === 'same' && !bothHaveParents) || unconnected(a) || unconnected(b)))
    if (likely) found.set(a < b ? `${a}|${b}` : `${b}|${a}`, a < b ? [a, b] : [b, a])
  }

  // Same-sounding names anywhere in the family.
  const buckets = new Map<string, string[]>()
  for (const id of real) {
    const key = keys.get(id)!
    if (key) buckets.set(key, [...(buckets.get(key) ?? []), id])
  }
  for (const bucket of buckets.values()) {
    for (let i = 0; i < bucket.length; i++) for (let j = i + 1; j < bucket.length; j++) check(bucket[i], bucket[j], false)
  }

  // A typo away, among people who share a parent, a partner or a child.
  const nearby = (ids: string[]) => {
    const list = ids.filter((id) => keys.has(id))
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [ka, kb] = [keys.get(list[i])!, keys.get(list[j])!]
        if (ka !== kb && Math.min(ka.length, kb.length) >= 4 && distance(ka, kb) <= 1) check(list[i], list[j], true)
      }
    }
  }
  for (const id of graph.people.keys()) {
    nearby(graph.children.get(id) ?? [])
    nearby(graph.partners.get(id) ?? [])
    nearby(graph.parents.get(id) ?? [])
  }

  return [...found.values()]
}

/** People who are recorded as their own ancestor: a loop of parent links. */
function ownAncestors(graph: FamilyGraph): string[] {
  // Peel off everyone with no remaining parents (Kahn's algorithm); whoever is
  // left is on a loop or descends from one, and the loop members are their own ancestor.
  const remaining = new Map([...graph.people.keys()].map((id) => [id, (graph.parents.get(id) ?? []).length]))
  const queue = [...remaining].filter(([, n]) => n === 0).map(([id]) => id)
  for (let i = 0; i < queue.length; i++) {
    for (const child of graph.children.get(queue[i]) ?? []) {
      const n = remaining.get(child)! - 1
      remaining.set(child, n)
      if (n === 0) queue.push(child)
    }
  }
  const done = new Set(queue)
  return [...graph.people.keys()].filter((id) => !done.has(id) && isAncestor(graph, id, id))
}

/** The family's gaps and doubtful records, most worth fixing first. */
export function findGaps(data: FamilyData, facts: Map<string, PersonFacts>, options: GapOptions = {}): GapReport {
  const graph = buildGraph(data)
  const everyone = [...graph.people.keys()].filter((id) => facts.has(id))
  const inScope = options.scope ? everyone.filter((id) => options.scope!.has(id)) : everyone
  const scope = new Set(inScope)
  const wanted = new Set(options.kinds ?? ISSUE_KINDS)
  const now = options.now ?? new Date()
  const { generation: gen, family } = generations(graph)

  const groups = Object.fromEntries(ISSUE_KINDS.map((k) => [k, [] as Issue[]])) as Record<IssueKind, Issue[]>
  const add = (issue: Issue) => {
    if (wanted.has(issue.kind) && scope.has(issue.person)) groups[issue.kind].push(issue)
  }

  const summary: Summary = { people: 0, birthYear: 0, photo: 0, article: 0, memories: 0, nativePlace: 0 }

  for (const id of inScope) {
    const f = facts.get(id)!
    const p = graph.people.get(id)!
    if (isPlaceholderPerson(f)) {
      add({ kind: 'placeholder', person: id })
      continue
    }

    summary.people++
    if (p.birth && p.birth.precision !== 'decade') summary.birthYear++
    if (f.hasPhoto) summary.photo++
    if (f.hasArticle) summary.article++
    if (f.memories > 0) summary.memories++
    if (f.hasNativePlace) summary.nativePlace++

    if (!p.birth) add({ kind: 'birth', person: id })
    else if (p.birth.precision === 'decade') add({ kind: 'birth', person: id, decadeOnly: true })
    if (!f.isLiving && !f.death) add({ kind: 'death', person: id })
    if (p.gender === 'unknown') add({ kind: 'gender', person: id })
    if (!f.hasNativePlace) add({ kind: 'nativePlace', person: id })
    if (!f.hasPhoto) add({ kind: 'photo', person: id })
    if (!f.hasArticle) add({ kind: 'article', person: id })
    if (f.memories === 0) add({ kind: 'memories', person: id })

    // The oldest generation of each family is where the records start;
    // anyone below it (or with no relatives at all) should have parents.
    const connected = graph.partners.has(id) || graph.children.has(id)
    if (!graph.parents.has(id) && (!connected || gen.get(id)! > 0)) add({ kind: 'parents', person: id })

    if (compareFuzzyDates(f.death, p.birth) === -1) add({ kind: 'deathBeforeBirth', person: id })
    if (f.isLiving && f.death) add({ kind: 'livingWithDeath', person: id })
    const born = p.birth && dateRange(p.birth)
    if (f.isLiving && !f.death && born && now.getUTCFullYear() - year(born[1]) > OLDEST_LIVING) {
      add({ kind: 'veryOld', person: id, years: now.getUTCFullYear() - year(born[1]) })
    }
  }

  // Birth parents born after, or barely before, their child. Step and
  // adoptive parents can be any age.
  if (wanted.has('childBeforeParent') || wanted.has('youngParent')) {
    for (const link of data.parentLinks) {
      if (link.kind !== 'biological') continue
      const child = graph.people.get(link.childId)?.birth
      const parent = graph.people.get(link.parentId)?.birth
      if (!child || !parent) continue
      if (compareFuzzyDates(child, parent) === -1) {
        add({ kind: 'childBeforeParent', person: link.childId, other: link.parentId })
        continue
      }
      const [c, p] = [dateRange(child), dateRange(parent)]
      if (c && p && year(c[1]) - year(p[0]) < YOUNGEST_PARENT) {
        add({ kind: 'youngParent', person: link.childId, other: link.parentId })
      }
    }
  }

  // A loop in the graph is never an error; a partnership between two people
  // also recorded as siblings, or as parent and child, is a mistake in the records.
  if (wanted.has('partnerLinkClash')) {
    const seen = new Set<string>()
    for (const { aId, bId } of data.partnerships) {
      const key = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`
      if (seen.has(key) || !graph.people.has(aId) || !graph.people.has(bId) || aId === bId) continue
      seen.add(key)
      if (areSiblings(graph, aId, bId) || isAncestor(graph, aId, bId) || isAncestor(graph, bId, aId)) {
        const [person, other] = scope.has(aId) ? [aId, bId] : [bId, aId]
        add({ kind: 'partnerLinkClash', person, other })
      }
    }
  }

  if (wanted.has('ownAncestor')) for (const id of ownAncestors(graph)) add({ kind: 'ownAncestor', person: id })

  if (wanted.has('duplicate')) {
    for (const [a, b] of duplicates(graph, facts, everyone)) {
      if (scope.has(a)) add({ kind: 'duplicate', person: a, other: b })
      else add({ kind: 'duplicate', person: b, other: a })
    }
  }

  if (wanted.has('ageOrder')) {
    const languages = options.languages ?? LANGUAGES
    for (const issue of ageQuestions(graph, everyone, languages, options.overrides, options.viewer)) {
      // In a member's view, only questions within their own close family.
      if (options.scope && !options.scope.has(issue.other!)) continue
      add(issue)
    }
  }

  // Nearest generations to the viewer first, then the best-connected people:
  // filling them in improves the most pages.
  const viewerGen = options.viewer ? gen.get(options.viewer) : undefined
  const viewerFamily = options.viewer ? family.get(options.viewer) : undefined
  const generationsAway = (id: string) =>
    viewerGen === undefined ? 0 : family.get(id) === viewerFamily ? Math.abs(gen.get(id)! - viewerGen) : 1e6
  const relativeCount = (id: string) =>
    (graph.parents.get(id)?.length ?? 0) +
    (graph.children.get(id)?.length ?? 0) +
    (graph.partners.get(id)?.length ?? 0) +
    siblingsOf(graph, id).length
  const order = new Map(
    inScope
      .map((id) => ({ id, d: generationsAway(id), r: relativeCount(id), name: facts.get(id)!.name }))
      .sort((a, b) => a.d - b.d || b.r - a.r || a.name.localeCompare(b.name))
      .map((x, i) => [x.id, i]),
  )
  for (const kind of ISSUE_KINDS) {
    groups[kind].sort((a, b) =>
      kind === 'ageOrder'
        ? b.settles! - a.settles! || order.get(a.person)! - order.get(b.person)!
        : order.get(a.person)! - order.get(b.person)!,
    )
  }

  return { summary, groups }
}
