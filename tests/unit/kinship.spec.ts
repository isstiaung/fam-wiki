import { describe, expect, it } from 'vitest'

import { compareFuzzyDates, parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { buildGraph } from '@/lib/family/graph'
import { kinship, type Language } from '@/lib/family/kinship'
import { lookupKeys } from '@/lib/family/kinship/descriptor'
import type {
  FamilyData,
  Gender,
  ParentKind,
  PartnershipEnd,
  ViewerRole,
} from '@/lib/family/types'
import { visibleFamily } from '@/lib/family/visibility'
import { sampleFamilyData } from '@/seed/sampleFamily'

function family() {
  const data: FamilyData = { people: [], parentLinks: [], partnerships: [] }
  return {
    data,
    person(id: string, gender: Gender, year?: number) {
      data.people.push({
        id,
        gender,
        birth: year ? { value: String(year), precision: 'year' } : null,
      })
    },
    children(parentIds: string[], childIds: string[], kind: ParentKind = 'biological') {
      for (const parentId of parentIds)
        for (const childId of childIds) data.parentLinks.push({ parentId, childId, kind })
    },
    marry(aId: string, bId: string, endReason?: PartnershipEnd) {
      data.partnerships.push({ aId, bId, endReason })
    },
  }
}

const arjunsFamily = sampleFamilyData

/**
 * A graph with a loop: `c` reaches `t1` and `t2` by two routes of the same
 * length, one through each parent.
 *
 *   t1 + t2 ─┬─ a (+ a2) ── p1 ─┬─ c
 *            └─ b (+ b2) ── p2 ─┘
 */
function twoRoutes() {
  const f = family()
  f.person('t1', 'male', 1930)
  f.person('t2', 'female', 1934)
  f.marry('t1', 't2')
  f.person('a', 'female', 1963)
  f.person('b', 'male', 1960)
  f.children(['t1', 't2'], ['a', 'b'])
  f.person('a2', 'male', 1958)
  f.person('b2', 'female', 1964)
  f.marry('a', 'a2')
  f.marry('b', 'b2')
  f.person('p1', 'male', 1990)
  f.person('p1Sibling', 'female', 1993)
  f.person('p2', 'female', 1992)
  f.children(['a', 'a2'], ['p1', 'p1Sibling'])
  f.children(['b', 'b2'], ['p2'])
  f.marry('p1', 'p2')
  f.person('c', 'female', 2020)
  f.children(['p1', 'p2'], ['c'])
  return f.data
}

/**
 * A loop whose two routes differ in length: `c` reaches `b` through `p`
 * (two steps) and through `a` (a parent, then a sibling).
 *
 *   t1 + t2 ─┬─ a ───────────────┬─ c
 *            └─ b (+ b2) ── p ───┘
 */
function unevenRoutes() {
  const f = family()
  f.person('t1', 'male', 1920)
  f.person('t2', 'female', 1925)
  f.person('a', 'male', 1945)
  f.person('b', 'female', 1950)
  f.marry('t1', 't2')
  f.children(['t1', 't2'], ['a', 'b'])
  f.person('b2', 'male', 1945)
  f.person('p', 'female', 1970)
  f.marry('b', 'b2')
  f.children(['b', 'b2'], ['p'])
  f.person('c', 'male', 1995)
  f.marry('a', 'p')
  f.children(['a', 'p'], ['c'])
  return f.data
}

function labelsFor(
  data: FamilyData,
  viewer: string,
  target: string,
  language: Language,
  role: ViewerRole = 'member',
) {
  const result = kinship(buildGraph(visibleFamily(data, role)), viewer, target, language)
  return {
    primary: result.primary?.latin ?? result.primary?.native,
    also: result.also.map((l) => l.latin ?? l.native),
    result,
  }
}

/** Every way the engine found from `viewer` to `target`, nearest first: who each route passes, and its table key. */
function routes(data: FamilyData, viewer: string, target: string, language: Language = 'ta') {
  const { result } = labelsFor(data, viewer, target, language)
  return [result.primary, ...result.also].map((label) => ({
    via: label!.path.slice(0, -1).map((step) => step.to),
    key: label!.key,
  }))
}

describe('kinship terms', () => {
  const data = arjunsFamily()
  const primary = (target: string, language: Language) =>
    labelsFor(data, 'arjun', target, language).primary

  it('distinguishes father’s elder and younger brothers', () => {
    expect(primary('ravi', 'ta')).toBe('Periyappa')
    expect(primary('ravi', 'te')).toBe('Pedananna')
    expect(primary('ravi', 'hi')).toBe('Tau')
    expect(primary('ravi', 'en')).toBe('uncle')
    expect(primary('suresh', 'ta')).toBe('Chithappa')
    expect(primary('suresh', 'te')).toBe('Babai')
    expect(primary('suresh', 'hi')).toBe('Chacha')
  })

  it('distinguishes paternal and maternal sides', () => {
    expect(primary('lakshmi', 'ta')).toBe('Athai')
    expect(primary('lakshmi', 'hi')).toBe('Bua')
    expect(primary('raman', 'ta')).toBe('Maama')
    expect(primary('raman', 'hi')).toBe('Phupha')
    expect(primary('shankar', 'ta')).toBe('Maama')
    expect(primary('shankar', 'hi')).toBe('Mama')
    expect(primary('shankar', 'en')).toBe('uncle')
    expect(primary('vasantha', 'ta')).toBe('Periyamma')
    expect(primary('vasantha', 'te')).toBe('Peddamma')
    expect(primary('vasantha', 'hi')).toBe('Mausi')
    expect(primary('usha', 'ta')).toBe('Chithi')
    expect(primary('usha', 'te')).toBe('Pinni')
    expect(primary('ammaThatha', 'hi')).toBe('Nana')
    expect(primary('thatha', 'hi')).toBe('Dada')
    expect(primary('ammaPaati', 'te')).toBe('Ammamma')
    expect(primary('paati', 'te')).toBe('Nanamma')
  })

  it('names parallel cousins as siblings by age relative to the viewer', () => {
    expect(primary('karthik', 'ta')).toBe('Anna')
    expect(primary('vijay', 'ta')).toBe('Thambi')
    expect(primary('karthik', 'te')).toBe('Annayya')
    expect(primary('vijay', 'te')).toBe('Thammudu')
    expect(primary('karthik', 'hi')).toBe('Chachera bhai')
  })

  it('uses the viewer’s gender for cousins through a father’s sister or a mother’s brother', () => {
    expect(primary('anand', 'ta')).toBe('Machan')
    expect(labelsFor(data, 'divya', 'anand', 'ta').primary).toBe('Athai magan')
    expect(primary('anand', 'hi')).toBe('Phuphera bhai')
    expect(primary('nithya', 'ta')).toBe('Maama magal')
    expect(primary('nithya', 'hi')).toBe('Mameri behen')
  })

  it('names a partner and the partner’s parents', () => {
    expect(primary('kavya', 'ta')).toBe('Manaivi')
    expect(primary('natarajan', 'ta')).toBe('Maamanaar')
    expect(primary('sudha', 'ta')).toBe('Maamiyaar')
    expect(primary('natarajan', 'hi')).toBe('Sasur')
    expect(primary('natarajan', 'en')).toBe('father-in-law')
    // One route each: nothing else to offer.
    expect(labelsFor(data, 'arjun', 'natarajan', 'ta').also).toEqual([])
    expect(labelsFor(data, 'arjun', 'kavya', 'ta').also).toEqual([])
  })

  it('offers both words when the term depends on an unknown age', () => {
    // Mani has no birth date, so we can't tell if he's older than Kumar.
    const { result } = labelsFor(data, 'arjun', 'mani', 'ta')
    expect(result.primary).toMatchObject({
      native: 'பெரியப்பா / சித்தப்பா',
      latin: 'Periyappa / Chithappa',
      fallback: false,
      ageUnknown: { person: 'mani', than: 'kumar' },
    })
    expect(labelsFor(data, 'arjun', 'mani', 'hi').result.primary?.latin).toBe('Tau / Chacha')
    // English doesn't care, so there's nothing to settle.
    const en = labelsFor(data, 'arjun', 'mani', 'en').result.primary
    expect(en?.native).toBe('uncle')
    expect(en?.ageUnknown).toBeUndefined()
  })

  it('offers both words for a cousin when the parent’s age is unknown too', () => {
    // Nobody's birth date is known except the viewer's: Tamil still calls a
    // mother's sister's son Anna or Thambi by his age, not by his mother's.
    const f = family()
    f.person('gran', 'female')
    f.person('mum', 'female')
    f.person('aunt', 'female')
    f.person('me', 'male', 1990)
    f.person('cousin', 'male')
    f.children(['gran'], ['mum', 'aunt'])
    f.children(['mum'], ['me'])
    f.children(['aunt'], ['cousin'])
    expect(labelsFor(f.data, 'me', 'cousin', 'ta').result.primary).toMatchObject({
      latin: 'Anna / Thambi',
      ageUnknown: { person: 'cousin', than: 'me' },
    })
  })

  it('falls back to a plain description when no term fits', () => {
    // Tamil has no word for a sibling whose gender isn't recorded.
    const f = family()
    f.person('mum', 'female')
    f.person('me', 'male', 1990)
    f.person('sib', 'unknown', 1985)
    f.children(['mum'], ['me', 'sib'])
    expect(labelsFor(f.data, 'me', 'sib', 'ta').result.primary).toMatchObject({
      fallback: true,
      native: 'elder sibling',
    })
  })

  it('applies family overrides', () => {
    const graph = buildGraph(visibleFamily(data, 'member'))
    const result = kinship(graph, 'arjun', 'ammaPaati', 'ta', {
      overrides: { ta: { 'M.M': { native: 'அம்மம்மா', latin: 'Ammamma' } } },
    })
    expect(result.primary?.latin).toBe('Ammamma')
  })

  it('lets a family override beat a more specific built-in term', () => {
    // Built-in has "m:M.B.S" (Machan for a male viewer); the family overrides the general key.
    const graph = buildGraph(visibleFamily(sampleFamilyData(), 'member'))
    const result = kinship(graph, 'divya', 'nithya', 'ta') // control: not affected
    expect(result.primary?.latin).toBe('Maama magal')
    const overridden = kinship(graph, 'arjun', 'anand', 'ta', {
      overrides: { ta: { 'F.Z.S': { native: 'அத்தான்', latin: 'Athaan' } } },
    })
    expect(overridden.primary?.latin).toBe('Athaan')
  })

  it('reports self', () => {
    expect(kinship(buildGraph(data), 'arjun', 'arjun', 'en').self).toBe(true)
  })
})

describe('loops in the family graph', () => {
  it('finds both routes to one person, the nearer one first', () => {
    const data = twoRoutes()
    // From p1, b is two steps away through a, and two steps away through p2.
    const found = routes(data, 'p1', 'b')
    expect(found.map((r) => r.via)).toEqual([['a'], ['p2']])
    expect(found[0].key).toBe('M.B')
    expect(found[1].key).toBe('W.F')
    // Each route gets the word that relation has in a family without a loop.
    for (const language of ['ta', 'te', 'hi', 'en'] as const) {
      const { primary, also } = labelsFor(data, 'p1', 'b', language)
      expect(primary).toBe(labelsFor(arjunsFamily(), 'arjun', 'shankar', language).primary)
      expect(also).toEqual([labelsFor(arjunsFamily(), 'arjun', 'natarajan', language).primary])
    }
  })

  it('puts a direct link ahead of a longer route to the same person', () => {
    const data = twoRoutes()
    const found = routes(data, 'p1', 'p2')
    expect(found.map((r) => r.via)).toEqual([[], ['a', 'b']])
    expect(found[0].key).toBe('W')
    expect(found[1].key).toBe('M.B.D')
  })

  it('gives someone below the loop both routes up to the same person', () => {
    const data = twoRoutes()
    const found = routes(data, 'c', 'b')
    expect(found.map((r) => r.via)).toEqual([['p2'], ['p1', 'a']])
    expect(found[0].key).toBe('M.F')
    // Tamil has no word for the longer route, so it's described in plain English.
    const { result } = labelsFor(data, 'c', 'b', 'ta')
    expect(result.also).toMatchObject([{ key: 'f:F.M.eB', fallback: true }])
  })

  it('does not invent detours for direct relatives', () => {
    const data = twoRoutes()
    expect(labelsFor(data, 'p1', 'c', 'en')).toMatchObject({
      primary: 'daughter',
      also: [],
    })
    expect(labelsFor(data, 'p1', 'p1Sibling', 'en')).toMatchObject({
      primary: 'sister',
      also: [],
    })
  })

  it('handles routes of different lengths', () => {
    const data = unevenRoutes()
    const found = routes(data, 'c', 'b')
    expect(found.map((r) => r.via)).toEqual([['p'], ['a']])
    expect(found[0].key).toBe('M.M')
    expect(found[1].key).toBe('F.Z')

    expect(routes(data, 'c', 'a')).toEqual([{ via: [], key: 'F' }])
  })
})

describe('neutral view', () => {
  const data = arjunsFamily()

  it('shows an adopted cousin only through the adoptive parents to members', () => {
    const member = labelsFor(data, 'arjun', 'bala', 'ta', 'member')
    expect(member.primary).toBe('Thambi')
    expect(member.also).not.toContain('Machan')

    const admin = labelsFor(data, 'arjun', 'bala', 'ta', 'admin')
    expect([admin.primary, ...admin.also]).toEqual(expect.arrayContaining(['Thambi', 'Machan']))
  })

  it('keeps the birth parent a step-parent adoption does not replace', () => {
    const data: FamilyData = {
      people: [
        { id: 'mum', gender: 'female' },
        { id: 'dad', gender: 'male' },
        { id: 'stepdad', gender: 'male' },
        { id: 'kid', gender: 'male' },
      ],
      parentLinks: [
        { parentId: 'mum', childId: 'kid', kind: 'biological' },
        { parentId: 'dad', childId: 'kid', kind: 'biological' },
        { parentId: 'stepdad', childId: 'kid', kind: 'adoptive' },
      ],
      partnerships: [],
    }
    const parents = visibleFamily(data, 'member')
      .parentLinks.map((l) => l.parentId)
      .sort()
    expect(parents).toEqual(['mum', 'stepdad'])
  })

  it('keeps the parent an adopter is married to, whatever their genders', () => {
    // Mum's wife adopts: neither gender rule applies, the marriage says who stays.
    const data: FamilyData = {
      people: [
        { id: 'mum', gender: 'female' },
        { id: 'dad', gender: 'male' },
        { id: 'wife', gender: 'female' },
        { id: 'kid', gender: 'male' },
      ],
      parentLinks: [
        { parentId: 'mum', childId: 'kid', kind: 'biological' },
        { parentId: 'dad', childId: 'kid', kind: 'biological' },
        { parentId: 'wife', childId: 'kid', kind: 'adoptive' },
      ],
      partnerships: [{ aId: 'mum', bId: 'wife' }],
    }
    const parents = visibleFamily(data, 'member').parentLinks.map((l) => l.parentId).sort()
    expect(parents).toEqual(['mum', 'wife'])
  })

  it('lets an adopter of unknown gender replace both birth parents', () => {
    const data: FamilyData = {
      people: [
        { id: 'mum', gender: 'female' },
        { id: 'dad', gender: 'male' },
        { id: 'guardian', gender: 'unknown' },
        { id: 'kid', gender: 'male' },
      ],
      parentLinks: [
        { parentId: 'mum', childId: 'kid', kind: 'biological' },
        { parentId: 'dad', childId: 'kid', kind: 'biological' },
        { parentId: 'guardian', childId: 'kid', kind: 'adoptive' },
      ],
      partnerships: [],
    }
    expect(visibleFamily(data, 'member').parentLinks.map((l) => l.parentId)).toEqual(['guardian'])
  })

  it('hides divorced partners from members', () => {
    expect(labelsFor(data, 'arjun', 'mohan', 'ta', 'member').result.primary).toBeUndefined()
    expect(labelsFor(data, 'arjun', 'mohan', 'ta', 'admin').primary).toBe('Chithappa')
  })
})

describe('descriptor lookup keys', () => {
  it('generalises from most to least specific', () => {
    expect(lookupKeys({ tokens: ['F', 'eB', 'S'], egoGender: 'm', egoAge: 'e' })).toEqual([
      'm:F.eB.S|e',
      'F.eB.S|e',
      'm:F.eB.S',
      'F.eB.S',
      'm:F.B.S|e',
      'F.B.S|e',
      'm:F.B.S',
      'F.B.S',
    ])
  })
})

describe('fuzzy dates', () => {
  it('compares only when the possible ranges do not overlap', () => {
    const year = (value: string) => ({ value, precision: 'year' as const })
    expect(compareFuzzyDates(year('1955'), year('1958'))).toBe(-1)
    expect(compareFuzzyDates(year('1958'), year('1955'))).toBe(1)
    expect(compareFuzzyDates(year('1955'), { value: '1955-06', precision: 'month' })).toBe(
      undefined,
    )
    expect(compareFuzzyDates({ ...year('1955'), circa: true }, year('1957'))).toBe(undefined)
    expect(compareFuzzyDates({ value: '1950', precision: 'decade' }, year('1962'))).toBe(-1)
    expect(compareFuzzyDates(year('1955'), null)).toBe(undefined)
  })
})

describe('fuzzy date input', () => {
  it('reads what people type', () => {
    expect(parseFuzzyDateInput('1968')).toEqual({ value: '1968', precision: 'year', circa: false })
    expect(parseFuzzyDateInput('1968-04')).toMatchObject({ precision: 'month' })
    expect(parseFuzzyDateInput('1968-04-12')).toMatchObject({ precision: 'day' })
    expect(parseFuzzyDateInput('1960s')).toEqual({ value: '1960', precision: 'decade', circa: false })
    expect(parseFuzzyDateInput("1960's")).toMatchObject({ precision: 'decade' })
    expect(parseFuzzyDateInput('c. 1968')).toMatchObject({ value: '1968', circa: true })
    expect(parseFuzzyDateInput('~1975')).toMatchObject({ value: '1975', circa: true })
    expect(parseFuzzyDateInput('1968', true)).toMatchObject({ circa: true })
    expect(parseFuzzyDateInput('circa 1968')).toMatchObject({ value: '1968', circa: true })
    expect(parseFuzzyDateInput('about 1970s')).toMatchObject({ value: '1970', precision: 'decade', circa: true })
    expect(parseFuzzyDateInput('ca. 1955')).toMatchObject({ value: '1955', circa: true })
  })

  it('rejects nonsense and treats empty as unknown', () => {
    expect(parseFuzzyDateInput('')).toBeNull()
    expect(parseFuzzyDateInput('  ')).toBeNull()
    expect(parseFuzzyDateInput('last summer')).toBe('invalid')
    expect(parseFuzzyDateInput('1968-13')).toBe('invalid')
    expect(parseFuzzyDateInput('68')).toBe('invalid')
  })
})
