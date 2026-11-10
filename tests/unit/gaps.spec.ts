import { describe, expect, it } from 'vitest'

import {
  branchOf,
  closeFamilyOf,
  findGaps,
  generations,
  MEMBER_KINDS,
  nameKey,
  type GapOptions,
  type PersonFacts,
} from '@/lib/family/gaps'
import { buildGraph } from '@/lib/family/graph'
import type { FamilyData, FuzzyDate, Gender } from '@/lib/family/types'
import { sampleFamilyData, samplePeople } from '@/seed/sampleFamily'

const NOW = new Date('2026-11-10T00:00:00Z')

/** A small family where everyone starts complete; tests take things away. */
function family() {
  const data: FamilyData = { people: [], parentLinks: [], partnerships: [] }
  const facts = new Map<string, PersonFacts>()
  const f = {
    data,
    facts,
    person(id: string, gender: Gender = 'male', born?: number | FuzzyDate | null, extra: Partial<PersonFacts> = {}) {
      const birth = born == null ? null : typeof born === 'number' ? { value: String(born), precision: 'year' as const } : born
      data.people.push({ id, gender, birth })
      facts.set(id, {
        id,
        name: id,
        isPlaceholder: false,
        isLiving: true,
        death: null,
        hasNativePlace: true,
        hasPhoto: true,
        hasArticle: true,
        memories: 1,
        ...extra,
      })
      return f
    },
    children(parents: string[], children: string[], kind: 'biological' | 'adoptive' | 'step' = 'biological') {
      for (const parentId of parents) for (const childId of children) data.parentLinks.push({ parentId, childId, kind })
      return f
    },
    marry(aId: string, bId: string) {
      data.partnerships.push({ aId, bId })
      return f
    },
    gaps(options: GapOptions = {}) {
      return findGaps(data, facts, { now: NOW, ...options })
    },
  }
  return f
}

/** Grandparents, two children with their partners, and a grandchild each. */
function threeGenerations() {
  return family()
    .person('gf', 'male', 1930)
    .person('gm', 'female', 1935)
    .marry('gf', 'gm')
    .person('son', 'male', 1960)
    .person('daughter', 'female', 1962)
    .children(['gf', 'gm'], ['son', 'daughter'])
    .person('sonWife', 'female', 1963)
    .marry('son', 'sonWife')
    .person('grandson', 'male', 1990)
    .children(['son', 'sonWife'], ['grandson'])
}

/**
 * A graph with a loop: `c` reaches `top` by two routes of the same length,
 * one through each parent.
 *
 *   top ─┬─ a ── p1 ─┬─ c
 *        └─ b ── p2 ─┘
 */
function twoRoutes() {
  return family()
    .person('top', 'male', 1930)
    .person('a', 'female', 1957)
    .person('b', 'male', 1955)
    .children(['top'], ['a', 'b'])
    .person('p1', 'male', 1985)
    .person('p2', 'female', 1987)
    .children(['a'], ['p1'])
    .children(['b'], ['p2'])
    .marry('p1', 'p2')
    .person('c', 'female', 2015)
    .children(['p1', 'p2'], ['c'])
}

/**
 * A loop whose two routes differ in length: `c` reaches `top` in two steps
 * through `a`, and in three through `p` and `b`.
 *
 *   top ─┬─ a ──────────┬─ c
 *        └─ b ── p ─────┘
 */
function unevenRoutes() {
  return family()
    .person('top', 'male', 1920)
    .person('a', 'male', 1945)
    .person('b', 'female', 1950)
    .children(['top'], ['a', 'b'])
    .person('p', 'female', 1970)
    .children(['b'], ['p'])
    .marry('a', 'p')
    .person('c', 'male', 1995)
    .children(['a', 'p'], ['c'])
}

/** The sample family (src/seed/sampleFamily.ts) with its real details: Mani has no birth date. */
function sample() {
  const data = sampleFamilyData()
  const facts = new Map<string, PersonFacts>(
    samplePeople.map((p) => [
      p.key,
      {
        id: p.key,
        name: p.givenName,
        isPlaceholder: false,
        isLiving: p.isLiving !== false,
        death: p.died ? { value: String(p.died).slice(0, 4), precision: 'year' } : null,
        hasNativePlace: Boolean(p.nativePlace),
        hasPhoto: false,
        hasArticle: ['kumar', 'paati', 'shankar'].includes(p.key),
        memories: 0,
      },
    ]),
  )
  return { data, facts }
}

const people = (issues: { person: string }[]) => issues.map((i) => i.person).sort()

describe('What’s missing: gaps', () => {
  it('summarises how complete the family is', () => {
    const f = threeGenerations()
    f.facts.get('son')!.hasPhoto = false
    f.facts.get('gf')!.memories = 0
    f.data.people.find((p) => p.id === 'grandson')!.birth = { value: '1990', precision: 'decade' }
    const { summary } = f.gaps()
    expect(summary).toEqual({ people: 6, birthYear: 5, photo: 5, article: 6, memories: 5, nativePlace: 6 })
  })

  it('lists missing and decade-only birth dates', () => {
    const f = family().person('a', 'male', null).person('b', 'male', { value: '1960', precision: 'decade' }).person('c', 'male', 1970)
    const { birth } = f.gaps().groups
    expect(birth.map((i) => [i.person, Boolean(i.decadeOnly)]).sort()).toEqual([
      ['a', false],
      ['b', true],
    ])
  })

  it('asks for a death date only for people marked not living', () => {
    const f = family()
      .person('living', 'male', 1980)
      .person('gone', 'male', 1920, { isLiving: false })
      .person('goneDated', 'male', 1920, { isLiving: false, death: { value: '1990', precision: 'year' } })
    expect(people(f.gaps().groups.death)).toEqual(['gone'])
  })

  it('lists people without a native place, photo, article, memories or gender', () => {
    const f = family()
      .person('a', 'male', 1950, { hasNativePlace: false, hasPhoto: false })
      .person('b', 'unknown', 1950, { hasArticle: false, memories: 0 })
    const { groups } = f.gaps()
    expect(people(groups.nativePlace)).toEqual(['a'])
    expect(people(groups.photo)).toEqual(['a'])
    expect(people(groups.article)).toEqual(['b'])
    expect(people(groups.memories)).toEqual(['b'])
    expect(people(groups.gender)).toEqual(['b'])
  })

  it('asks for parents below the oldest generation, and for anyone unconnected', () => {
    const f = threeGenerations().person('loner', 'female', 1970)
    // The grandparents are where the records start; the son's wife married in.
    expect(people(f.gaps().groups.parents)).toEqual(['loner', 'sonWife'])
  })

  it('works out generations across families joined by a partnership', () => {
    const { data } = sample()
    const { generation } = generations(buildGraph(data))
    expect(generation.get('thatha')).toBe(0)
    expect(generation.get('ammaThatha')).toBe(0)
    expect(generation.get('kumar')).toBe(1)
    expect(generation.get('natarajan')).toBe(1)
    expect(generation.get('arjun')).toBe(2)
    expect(generation.get('kavya')).toBe(2)
    expect(generation.get('aditi')).toBe(3)
  })

  it('works out generations when the graph has a loop', () => {
    const level = (data: FamilyData) => Object.fromEntries(generations(buildGraph(data)).generation)
    expect(level(twoRoutes().data)).toEqual({ top: 0, a: 1, b: 1, p1: 2, p2: 2, c: 3 })
    // The two routes to p disagree by a generation here; the first reading (a's partner) wins.
    expect(level(unevenRoutes().data)).toEqual({ top: 0, a: 1, b: 1, p: 1, c: 2 })
  })

  it('lists placeholders once, not under every other gap', () => {
    const f = family()
      .person('p1', 'unknown', null, { isPlaceholder: true, hasPhoto: false })
      .person('p2', 'male', null, { name: 'Name unknown', hasArticle: false })
      .person('real', 'male', 1950)
      .children(['p1', 'p2'], ['real'])
    const { groups, summary } = f.gaps()
    expect(people(groups.placeholder)).toEqual(['p1', 'p2'])
    expect(groups.birth).toEqual([])
    expect(groups.photo).toEqual([])
    expect(summary.people).toBe(1)
  })
})

describe('What’s missing: who is older', () => {
  it('asks whether Mani is older or younger than Kumar', () => {
    const { data, facts } = sample()
    const { ageOrder } = findGaps(data, facts, { languages: ['ta'], now: NOW }).groups
    expect(ageOrder.map((i) => i.person)).toEqual(['mani'])
    const [mani] = ageOrder
    // Kumar's side settles the most words: his own, his wife's, children's and grandchild's.
    expect(mani.other).toBe('kumar')
    expect(mani.alsoThan?.sort()).toEqual(['lakshmi', 'ravi', 'suresh'])
    expect(mani.settles).toBeGreaterThan(8)
    expect(mani.example).toMatchObject({ target: 'mani' })
  })

  it('gives an example from the viewer’s side, in the first language that cares', () => {
    const { data, facts } = sample()
    const [mani] = findGaps(data, facts, { languages: ['en', 'ta'], viewer: 'arjun', now: NOW }).groups.ageOrder
    expect(mani.example).toEqual({ viewer: 'arjun', target: 'mani', native: 'பெரியப்பா / சித்தப்பா', latin: 'Periyappa / Chithappa' })
    const [inHindi] = findGaps(data, facts, { languages: ['hi', 'ta'], viewer: 'arjun', now: NOW }).groups.ageOrder
    expect(inHindi.example?.latin).toBe('Tau / Chacha')
  })

  it('has nothing to ask when the language doesn’t care, or ages are known', () => {
    const { data, facts } = sample()
    expect(findGaps(data, facts, { languages: ['en'], now: NOW }).groups.ageOrder).toEqual([])

    data.people.find((p) => p.id === 'mani')!.birth = { value: '1966', precision: 'year' }
    expect(findGaps(data, facts, { now: NOW }).groups.ageOrder).toEqual([])
  })

  it('counts birth order as knowing who is older', () => {
    const f = family()
      .person('dad', 'male', 1930)
      .person('mum', 'female', 1932)
      .person('x', 'male', null)
      .person('y', 'male', null)
      .children(['dad', 'mum'], ['x', 'y'])
    expect(f.gaps({ languages: ['ta'] }).groups.ageOrder).toHaveLength(1)
    f.data.people.find((p) => p.id === 'x')!.birthOrder = 1
    f.data.people.find((p) => p.id === 'y')!.birthOrder = 2
    expect(f.gaps({ languages: ['ta'] }).groups.ageOrder).toEqual([])
  })

  it('asks about parallel cousins whose ages are unknown', () => {
    // Tamil calls a father's brother's son anna or thambi by his age.
    const f = family()
      .person('gf', 'male', 1920)
      .person('b1', 'male', 1950)
      .person('b2', 'male', 1955)
      .children(['gf'], ['b1', 'b2'])
      .person('c1', 'male', null)
      .person('c2', 'male', 1985)
      .children(['b1'], ['c1'])
      .children(['b2'], ['c2'])
    const questions = f.gaps({ languages: ['ta'] }).groups.ageOrder
    expect(questions.map((q) => [q.person, q.other])).toEqual([['c1', 'c2']])
  })

  it('only asks a member about their close family', () => {
    const { data, facts } = sample()
    const graph = buildGraph(data)
    const near = closeFamilyOf(graph, 'karthik')
    // Karthik's periyappa/chithappa question is Mani vs Ravi, his father.
    const forKarthik = findGaps(data, facts, { scope: near, kinds: MEMBER_KINDS, languages: ['ta'], now: NOW })
    expect(forKarthik.groups.ageOrder.map((q) => q.person)).toEqual(['mani'])
    const forAditi = findGaps(data, facts, { scope: closeFamilyOf(graph, 'aditi'), languages: ['ta'], now: NOW })
    expect(forAditi.groups.ageOrder).toEqual([])
  })
})

describe('What’s missing: warnings', () => {
  it('flags a death before birth, and a living person with a death date', () => {
    const f = family()
      .person('a', 'male', 1950, { isLiving: false, death: { value: '1940', precision: 'year' } })
      .person('b', 'male', 1950, { death: { value: '2000', precision: 'year' } })
    const { groups } = f.gaps()
    expect(people(groups.deathBeforeBirth)).toEqual(['a'])
    expect(people(groups.livingWithDeath)).toEqual(['b'])
  })

  it('flags someone marked living who would be over 110', () => {
    const f = family().person('old', 'female', 1900).person('fine', 'female', 1930)
    const [old] = f.gaps().groups.veryOld
    expect(old).toMatchObject({ person: 'old', years: 126 })
    expect(f.gaps().groups.veryOld).toHaveLength(1)
  })

  it('flags a child born before a birth parent, or a parent under 12', () => {
    const f = family()
      .person('dad', 'male', 1960)
      .person('mum', 'female', 1952)
      .person('kid', 'male', 1958)
      .children(['dad', 'mum'], ['kid'])
      .person('stepdad', 'male', 1975)
      .children(['stepdad'], ['kid'], 'step')
    const { groups } = f.gaps()
    expect(groups.childBeforeParent).toEqual([{ kind: 'childBeforeParent', person: 'kid', other: 'dad' }])
    expect(groups.youngParent).toEqual([{ kind: 'youngParent', person: 'kid', other: 'mum' }])
  })

  it('flags a partnership recorded between siblings, or between a parent and child', () => {
    // The kind of record a wrong pick in a form leaves behind.
    const f = family()
      .person('top', 'male', 1930)
      .person('x', 'male', 1955)
      .person('y', 'female', 1957)
      .children(['top'], ['x', 'y'])
      .marry('x', 'y')
      .marry('top', 'y')
    expect(f.gaps().groups.partnerLinkClash.map((i) => [i.person, i.other])).toEqual([
      ['top', 'y'],
      ['x', 'y'],
    ])
  })

  it('has no warning for a graph with loops', () => {
    const { data, facts } = sample()
    expect(findGaps(data, facts, { now: NOW }).groups.partnerLinkClash).toEqual([])

    for (const f of [twoRoutes(), unevenRoutes()]) {
      expect(f.gaps().groups.partnerLinkClash).toEqual([])
      expect(f.gaps().groups.ownAncestor).toEqual([])
    }
  })

  it('flags a loop of parent links', () => {
    const f = family()
      .person('a', 'male', null)
      .person('b', 'male', null)
      .person('c', 'male', null)
      .person('d', 'male', null)
      .children(['a'], ['b'])
      .children(['b'], ['c'])
      .children(['c'], ['a'])
      .children(['c'], ['d'])
    // d descends from the loop but isn't part of it.
    expect(people(f.gaps().groups.ownAncestor)).toEqual(['a', 'b', 'c'])
  })
})

describe('What’s missing: likely duplicates', () => {
  it('matches names that sound alike', () => {
    expect(nameKey('Lakshmi')).toBe(nameKey('Laxmi'))
    expect(nameKey('Lakshmy')).toBe(nameKey('Lakshmi'))
    expect(nameKey('Sreedhar')).toBe(nameKey('Sridhar'))
    expect(nameKey('Thangam')).toBe(nameKey('Tangam'))
    expect(nameKey('Ravi')).not.toBe(nameKey('Raghu'))
    expect(nameKey('லக்ஷ்மி')).toBe('லக்ஷ்மி')
  })

  const pairs = (f: ReturnType<typeof family>) => f.gaps().groups.duplicate.map((i) => [i.person, i.other].sort())

  it('flags the same name with the same parents', () => {
    const f = family()
      .person('dad', 'male', 1930)
      .person('l1', 'female', 1957, { name: 'Lakshmi' })
      .person('l2', 'female', null, { name: 'Laxmi' })
      .children(['dad'], ['l1', 'l2'])
    expect(pairs(f)).toEqual([['l1', 'l2']])
  })

  it('flags a near-miss spelling among siblings or partners', () => {
    const f = family()
      .person('dad', 'male', 1930)
      .person('s1', 'male', 1960, { name: 'Suresh' })
      .person('s2', 'male', 1960, { name: 'Suresn' })
      .children(['dad'], ['s1', 's2'])
    expect(pairs(f)).toEqual([['s1', 's2']])
  })

  it('flags the same name and birth year, or an unconnected copy', () => {
    const f = family()
      .person('dad', 'male', 1930)
      .person('r1', 'male', 1955, { name: 'Ravi' })
      .children(['dad'], ['r1'])
      .person('wife', 'female', 1958)
      .person('r2', 'male', { value: '1955', precision: 'year', circa: true }, { name: 'Ravi' })
      .marry('wife', 'r2')
      .person('k1', 'male', 1958, { name: 'Kumar' })
      .children(['dad'], ['k1'])
      .person('k2', 'male', null, { name: 'Kumar' })
    expect(pairs(f).sort()).toEqual([
      ['k1', 'k2'],
      ['r1', 'r2'],
    ])
  })

  it('leaves alone cousins named after a grandparent, and a son named after his father', () => {
    const f = family()
      .person('gf', 'male', 1920, { name: 'Venkatesan' })
      .person('a', 'male', 1950)
      .person('b', 'male', 1952)
      .children(['gf'], ['a', 'b'])
      .person('v1', 'male', 1980, { name: 'Venkatesan' })
      .person('v2', 'male', 1980, { name: 'Venkatesan' })
      .children(['a'], ['v1'])
      .children(['b'], ['v2'])
      .person('jr', 'male', null, { name: 'Venkatesan' })
      .children(['gf'], ['jr'])
    // jr shares gf's name but is his son; v1 and v2 have different fathers.
    // jr and v1/v2 share nothing but a name and have different-generation parents.
    expect(pairs(f)).toEqual([])
  })

  it('leaves alone two people with the same name born years apart', () => {
    const f = family()
      .person('dad', 'male', 1930)
      .person('m1', 'male', 1950, { name: 'Mani' })
      .person('m2', 'male', 1962, { name: 'Mani' })
      .children(['dad'], ['m1', 'm2'])
    expect(pairs(f)).toEqual([])
  })
})

describe('What’s missing: priorities and branches', () => {
  it('puts the viewer’s nearest generations first, then the best connected', () => {
    const f = threeGenerations()
    for (const p of f.data.people) f.facts.get(p.id)!.hasPhoto = false
    expect(f.gaps({ viewer: 'grandson' }).groups.photo.map((i) => i.person)).toEqual([
      'grandson',
      'son', // parents, sister, wife and son
      'daughter', // parents and brother
      'sonWife',
      'gf',
      'gm',
    ])
    // Without a viewer, the best connected come first.
    expect(f.gaps().groups.photo[0].person).toBe('son')
  })

  it('narrows to a branch: descendants and their partners', () => {
    const { data } = sample()
    const graph = buildGraph(data)
    expect([...branchOf(graph, 'kumar')].sort()).toEqual(['aditi', 'arjun', 'divya', 'kavya', 'kumar', 'meena', 'priya'])

    const { facts } = sample()
    const { summary, groups } = findGaps(data, facts, { scope: branchOf(graph, 'kumar'), now: NOW })
    expect(summary.people).toBe(7)
    expect(groups.photo).toHaveLength(7)
    expect(groups.ageOrder).toEqual([])
  })

  it('only computes the kinds asked for', () => {
    const { data, facts } = sample()
    const { groups } = findGaps(data, facts, { kinds: ['photo'], now: NOW })
    expect(groups.photo.length).toBeGreaterThan(0)
    expect(groups.birth).toEqual([])
    expect(groups.ageOrder).toEqual([])
  })

  it('stays fast for a few thousand people', () => {
    // Ten generations of three children each from six couples: ~3,000 people,
    // with every third person missing a birth date and names often repeated.
    const f = family()
    let n = 0
    const letters = 'abcdefghijklmnopqrst'
    const add = (born: number | null) => {
      const id = `p${n++}`
      const name = `Ra${letters[n % 20]}${letters[Math.floor(n / 20) % 20]}`
      f.person(id, n % 2 ? 'male' : 'female', n % 3 ? born : null, { name, hasPhoto: n % 4 > 0 })
      return id
    }
    let couples: [string, string][] = Array.from({ length: 6 }, () => [add(1800), add(1802)])
    for (let g = 1; couples.length && n < 3000; g++) {
      const next: [string, string][] = []
      for (const [a, b] of couples) {
        f.marry(a, b)
        const kids = [add(1800 + g * 25), add(1802 + g * 25), add(1804 + g * 25)]
        f.children([a, b], kids)
        for (const kid of kids.slice(0, 2)) next.push([kid, add(1800 + g * 25)])
      }
      couples = next
    }
    const start = performance.now()
    const report = f.gaps({ viewer: 'p0' })
    const ms = performance.now() - start
    expect(report.summary.people).toBeGreaterThan(2500)
    expect(report.groups.ageOrder.length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(3000)
  })
})
