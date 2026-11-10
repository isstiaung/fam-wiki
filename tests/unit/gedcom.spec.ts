import { describe, expect, it } from 'vitest'

import type { FuzzyDate } from '@/lib/family/types'
import { fromGedcomDate, toGedcomDate } from '@/lib/gedcom/dates'
import { buildFamilies, buildGedcom, type GedcomTree } from '@/lib/gedcom/export'
import { planGedcom } from '@/lib/gedcom/import'
import { GedcomWriter, parseGedcom } from '@/lib/gedcom/lines'
import { OLDEST_LIVING } from '@/lib/import/plan'
import { t } from './translator'

const year = (value: string, circa = false): FuzzyDate => ({ value, precision: 'year', circa })

/**
 * Three generations with an adoption, a step-parent, a divorce, a placeholder
 * and dates of every precision. Shankar and Meena have a daughter, Nithya, and
 * adopted Bala; Kavya married in, and her parents aren't recorded.
 */
const TREE: GedcomTree = {
  people: [
    { id: '1', givenName: 'Venkatesan', nicknames: ['Thatha'], gender: 'male', isLiving: false, birth: { value: '1928-04-12', precision: 'day' }, death: year('2005', true), nativePlace: 'Madurai', occupation: 'Schoolteacher', nakshatram: 'rohini' },
    { id: '2', givenName: 'Kamakshi', nicknames: ['Paati', 'Amma'], gender: 'female', isLiving: false, birth: { value: '1930', precision: 'decade' } },
    { id: '3', givenName: 'Lakshmi', gender: 'female', nicknames: [], isLiving: true, birth: { value: '1958-06', precision: 'month' }, currentLocation: 'Chennai' },
    { id: '4', givenName: 'Shankar', familyName: 'Iyer', gender: 'male', nicknames: [], isLiving: true, birth: year('1960'), birthOrder: 2 },
    { id: '5', givenName: 'Ravi', gender: 'male', nicknames: [], isLiving: true },
    { id: '6', givenName: 'Arjun', gender: 'male', nicknames: [], isLiving: true, birth: year('1985') },
    { id: '7', givenName: 'Kavya', gender: 'female', nicknames: [], isLiving: true, birth: year('1988') },
    { id: '8', givenName: 'Meena', gender: 'female', nicknames: [], isLiving: true },
    { id: '9', givenName: 'Bala', gender: 'male', nicknames: [], isLiving: true },
    { id: '10', givenName: 'Usha', gender: 'female', nicknames: [], isLiving: true },
    { id: '11', givenName: 'Mohan', gender: 'male', nicknames: [], isLiving: true },
    { id: '12', givenName: 'Unknown', gender: 'unknown', nicknames: [], isLiving: false, isPlaceholder: true },
    { id: '13', givenName: 'Nithya', gender: 'female', nicknames: [], isLiving: true },
  ],
  parentLinks: [
    { parentId: '1', childId: '3', kind: 'biological' },
    { parentId: '2', childId: '3', kind: 'biological' },
    { parentId: '1', childId: '4', kind: 'biological' },
    { parentId: '2', childId: '4', kind: 'biological' },
    { parentId: '3', childId: '6', kind: 'biological' },
    { parentId: '5', childId: '6', kind: 'biological' },
    { parentId: '4', childId: '13', kind: 'biological' },
    { parentId: '8', childId: '13', kind: 'biological' },
    // Bala: adopted by Shankar and Meena; his birth mother is the placeholder.
    { parentId: '4', childId: '9', kind: 'adoptive' },
    { parentId: '8', childId: '9', kind: 'adoptive' },
    { parentId: '12', childId: '9', kind: 'biological' },
    // Usha's stepfather Mohan.
    { parentId: '3', childId: '10', kind: 'biological' },
    { parentId: '11', childId: '10', kind: 'step' },
  ],
  partnerships: [
    { aId: '1', bId: '2', start: year('1950', true), endReason: 'death' },
    { aId: '3', bId: '5', start: { value: '1980', precision: 'decade' } },
    { aId: '4', bId: '8' },
    { aId: '6', bId: '7', start: { value: '2012-02-03', precision: 'day' } },
    { aId: '3', bId: '11', endReason: 'divorce', end: year('1999') },
  ],
}

/**
 * A graph with a loop: `C` reaches `Top` by two routes, one through each parent.
 *
 *   Top ─┬─ A ── P1 ─┬─ C
 *        └─ B ── P2 ─┘
 */
const LOOPED: GedcomTree = {
  people: ['Top', 'A', 'B', 'P1', 'P2', 'C'].map((givenName, i): GedcomTree['people'][number] => ({
    id: String(i + 1),
    givenName,
    gender: i % 2 ? 'female' : 'male',
    nicknames: [],
    isLiving: true,
  })),
  parentLinks: [
    { parentId: '1', childId: '2', kind: 'biological' },
    { parentId: '1', childId: '3', kind: 'biological' },
    { parentId: '2', childId: '4', kind: 'biological' },
    { parentId: '3', childId: '5', kind: 'biological' },
    { parentId: '4', childId: '6', kind: 'biological' },
    { parentId: '5', childId: '6', kind: 'biological' },
  ],
  partnerships: [{ aId: '4', bId: '5' }],
}

const full = { labelKinds: true, livingDetails: true, now: new Date('2026-11-10') }

describe('GEDCOM dates', () => {
  it('writes every precision', () => {
    expect(toGedcomDate({ value: '1968-04-12', precision: 'day' })).toBe('12 APR 1968')
    expect(toGedcomDate({ value: '1968-04', precision: 'month', circa: true })).toBe('ABT APR 1968')
    expect(toGedcomDate(year('1968', true))).toBe('ABT 1968')
    expect(toGedcomDate({ value: '1964', precision: 'decade' })).toBe('BET 1960 AND 1969')
    expect(toGedcomDate(null)).toBeUndefined()
  })

  it('reads them back', () => {
    for (const d of [
      { value: '1968-04-12', precision: 'day', circa: false },
      { value: '1968-04', precision: 'month', circa: true },
      { value: '1968', precision: 'year', circa: true },
      { value: '1960', precision: 'decade', circa: false },
    ] as FuzzyDate[]) {
      expect(fromGedcomDate(toGedcomDate(d))).toEqual({ date: d })
    }
  })

  it('makes other apps’ dates as vague as they need to be', () => {
    expect(fromGedcomDate('EST 1900').date).toEqual(year('1900', true))
    expect(fromGedcomDate('cal 3 mar 1901').date).toEqual({ value: '1901-03-03', precision: 'day', circa: true })
    expect(fromGedcomDate('BEF 1900')).toEqual({ date: year('1899', true), lossy: true })
    expect(fromGedcomDate('AFT 1900')).toEqual({ date: year('1901', true), lossy: true })
    expect(fromGedcomDate('BET 1901 AND 1905')).toEqual({ date: year('1903', true), lossy: true })
    expect(fromGedcomDate('FROM 1950 TO 1959').date).toEqual({ value: '1950', precision: 'decade', circa: false })
    expect(fromGedcomDate('INT 1947 (around partition)').date).toEqual(year('1947'))
    expect(fromGedcomDate('1750/51').date).toEqual(year('1750'))
    expect(fromGedcomDate('@#DJULIAN@ 1700')).toEqual({ date: year('1700', true), lossy: true })
    expect(fromGedcomDate('(sometime after the war)')).toEqual({ date: null, lossy: true })
    expect(fromGedcomDate('31 FOO 1900')).toEqual({ date: null, lossy: true })
  })
})

describe('GEDCOM lines', () => {
  it('splits long and multi-line values with CONC and CONT, and joins them again', () => {
    const long = 'word '.repeat(80).trim()
    const text = new GedcomWriter().line(0, 'NOTE', undefined, '@N1@').line(1, 'TEXT', `${long}\nsecond line`).toString()
    const lines = text.trim().split('\r\n')
    expect(lines.every((l) => l.length <= 255)).toBe(true)
    expect(lines.filter((l) => l.startsWith('2 CONC')).length).toBeGreaterThan(0)
    expect(lines).toContain('2 CONT second line')
    expect(parseGedcom(text).records[0].children[0].value).toBe(`${long}\nsecond line`)
  })

  it('reports lines it can’t read', () => {
    const { records, badLines } = parseGedcom('0 HEAD\nnonsense\n2 ORPHAN x\n0 TRLR')
    expect(records.map((r) => r.tag)).toEqual(['HEAD', 'TRLR'])
    expect(badLines).toEqual([2, 3])
  })
})

describe('GEDCOM export and import', () => {
  const roundTrip = (tree: GedcomTree, options = full) => planGedcom(buildGedcom(tree, options), t, options.now)
  const keyOf = (plan: ReturnType<typeof planGedcom>) => {
    const name = new Map(plan.people.map((p) => [p.key, p.givenName]))
    return (key: string) => name.get(key)!
  }

  it('round-trips people, dates, places and nicknames', () => {
    const plan = roundTrip(TREE)
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toEqual([])
    const by = new Map(plan.people.map((p) => [p.givenName, p]))
    expect(by.get('Venkatesan')).toMatchObject({
      nicknames: ['Thatha'],
      gender: 'male',
      isLiving: false,
      birth: { value: '1928-04-12', precision: 'day', circa: false },
      death: { value: '2005', precision: 'year', circa: true },
      nativePlace: 'Madurai',
      occupation: 'Schoolteacher',
      nakshatram: 'rohini',
    })
    expect(by.get('Kamakshi')).toMatchObject({ nicknames: ['Paati', 'Amma'], birth: { value: '1930', precision: 'decade' } })
    expect(by.get('Lakshmi')).toMatchObject({ birth: { value: '1958-06', precision: 'month' }, currentLocation: 'Chennai', isLiving: true })
    expect(by.get('Shankar')).toMatchObject({ familyName: 'Iyer', birthOrder: 2 })
    expect(by.get('Unknown')).toMatchObject({ isPlaceholder: true, isLiving: false, gender: 'unknown' })
  })

  it('gives a person the same id in every export, whoever else is in the file', () => {
    // A re-import finds people by these ids. Numbered by position, everyone after a
    // person who was added, deleted or left out (a member's export) became someone else.
    const ids = (tree: GedcomTree) => Object.fromEntries(roundTrip(tree).people.map((p) => [p.givenName, p.key]))
    const all = ids(TREE)
    expect(all).toMatchObject({ Venkatesan: '@I1@', Lakshmi: '@I3@', Mohan: '@I11@' })
    const fewer: GedcomTree = { people: TREE.people.filter((p) => !['2', '5', '8'].includes(p.id)), parentLinks: [], partnerships: [] }
    expect(ids(fewer)).toEqual(Object.fromEntries(fewer.people.map((p) => [p.givenName, all[p.givenName]])))
    // And the links still join the right people.
    const sparse: GedcomTree = {
      people: [
        { id: '40', givenName: 'Amma', gender: 'female', nicknames: [], isLiving: true },
        { id: '7', givenName: 'Appa', gender: 'male', nicknames: [], isLiving: true },
        { id: '112', givenName: 'Kutti', gender: 'female', nicknames: [], isLiving: true },
      ],
      parentLinks: [
        { parentId: '40', childId: '112', kind: 'biological' },
        { parentId: '7', childId: '112', kind: 'biological' },
      ],
      partnerships: [{ aId: '7', bId: '40' }],
    }
    const plan = roundTrip(sparse)
    expect(plan.errors).toEqual([])
    expect(plan.people.map((p) => p.key).sort()).toEqual(['@I112@', '@I40@', '@I7@'])
    expect(plan.parentLinks.map((l) => `${l.parentKey}>${l.childKey}`).sort()).toEqual(['@I40@>@I112@', '@I7@>@I112@'])
  })

  it('keeps a loop in the graph: every link on both routes comes back', () => {
    const plan = roundTrip(LOOPED)
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toEqual([])
    const name = keyOf(plan)
    expect(plan.parentLinks.map((l) => `${name(l.parentKey)}>${name(l.childKey)}`).sort()).toEqual(['A>P1', 'B>P2', 'P1>C', 'P2>C', 'Top>A', 'Top>B'])
    expect(plan.partnerships.map((p) => [name(p.aKey), name(p.bKey)].sort().join('&'))).toEqual(['P1&P2'])
  })

  it('keeps adoption, a step-parent and a divorce', () => {
    const plan = roundTrip(TREE)
    const name = keyOf(plan)
    const links = plan.parentLinks.map((l) => `${name(l.parentKey)}>${name(l.childKey)}:${l.kind}`).sort()
    expect(links).toEqual(
      TREE.parentLinks
        .map((l) => {
          const n = (id: string) => TREE.people.find((p) => p.id === id)!.givenName
          return `${n(l.parentId)}>${n(l.childId)}:${l.kind}`
        })
        .sort(),
    )
    const partners = plan.partnerships.map((p) => ({ pair: [name(p.aKey), name(p.bKey)].sort().join('&'), start: p.start, end: p.end, endReason: p.endReason }))
    expect(partners).toEqual(
      expect.arrayContaining([
        { pair: 'Arjun&Kavya', start: { value: '2012-02-03', precision: 'day', circa: false }, end: null, endReason: undefined },
        { pair: 'Kamakshi&Venkatesan', start: { value: '1950', precision: 'year', circa: true }, end: null, endReason: undefined },
        { pair: 'Lakshmi&Ravi', start: { value: '1980', precision: 'decade', circa: false }, end: null, endReason: undefined },
        { pair: 'Lakshmi&Mohan', start: null, end: { value: '1999', precision: 'year', circa: false }, endReason: 'divorce' },
      ]),
    )
    expect(partners).toHaveLength(5)
  })

  it('shows members the neutral view and keeps living people’s details out', () => {
    const member = buildGedcom(
      {
        ...TREE,
        // What loadGedcomTree hands a member: hidden links gone, kinds unlabelled.
        parentLinks: TREE.parentLinks.filter((l) => l.parentId !== '12').map((l) => ({ ...l, kind: 'biological' as const })),
        partnerships: TREE.partnerships.filter((p) => p.endReason !== 'divorce'),
      },
      { labelKinds: false, livingDetails: false, now: full.now },
    )
    expect(member).not.toMatch(/_FREL|_MREL|PEDI|DIV/)
    expect(member).not.toContain('Chennai') // Lakshmi is living
    expect(member).not.toContain('1958')
    expect(member).not.toContain('2012') // a living couple's wedding date
    expect(member).toContain('Madurai') // Venkatesan isn't
    expect(member).toContain('12 APR 1928')
    expect(member).toContain('1 NAME Lakshmi //')
  })

  it('reads a GEDCOM from another app', () => {
    const file = [
      '﻿0 HEAD',
      '1 CHAR ANSEL',
      '0 @P1@ INDI',
      '1 NAME John /Smith/',
      '1 NAME Johnny // ',
      '2 TYPE aka',
      '1 SEX M',
      '1 BIRT',
      '2 DATE BET 1801 AND 1805',
      '2 PLAC Leeds',
      '0 @P2@ INDI',
      '1 NAME //',
      '1 SEX F',
      '0 @P3@ INDI',
      '1 NAME Alice /Smith/',
      '1 FAMC @F1@',
      '2 PEDI adopted',
      '0 @F1@ FAM',
      '1 HUSB @P1@',
      '1 WIFE @P2@',
      '1 CHIL @P3@',
      '1 CHIL @P9@',
      '1 MARR',
      '2 DATE ABT 1830',
      '0 TRLR',
    ].join('\n')
    const plan = planGedcom(file, t, new Date('2026-11-10'))
    expect(plan.errors).toEqual([])
    expect(plan.people).toEqual([
      expect.objectContaining({ key: '@P1@', givenName: 'John', familyName: 'Smith', nicknames: ['Johnny'], nativePlace: 'Leeds', isLiving: false }),
      expect.objectContaining({ key: '@P2@', givenName: 'Unknown', isPlaceholder: true, gender: 'female' }),
      expect.objectContaining({ key: '@P3@', givenName: 'Alice', isLiving: true }),
    ])
    expect(plan.parentLinks).toEqual([
      { parentKey: '@P1@', childKey: '@P3@', kind: 'adoptive' },
      { parentKey: '@P2@', childKey: '@P3@', kind: 'adoptive' },
    ])
    expect(plan.partnerships).toEqual([expect.objectContaining({ aKey: '@P1@', bKey: '@P2@', start: year('1830', true) })])
    expect(plan.warnings).toEqual([
      t('gedcom.ansel'),
      t('gedcom.vagueDate', { where: t('gedcom.where', { line: '3', xref: '@P1@' }), value: 'BET 1801 AND 1805' }),
      t('gedcom.missingPerson', { where: t('gedcom.where', { line: '18', xref: '@F1@' }), xref: '@P9@' }),
    ])
  })

  it('keeps birth parents together when a child also has an adoptive parent', () => {
    const tree: GedcomTree = {
      people: [
        { id: '1', givenName: 'Adopter', gender: 'female', nicknames: [], isLiving: true },
        { id: '2', givenName: 'Father', gender: 'male', nicknames: [], isLiving: true },
        { id: '3', givenName: 'Mother', gender: 'female', nicknames: [], isLiving: true },
        { id: '4', givenName: 'Child', gender: 'male', nicknames: [], isLiving: true },
      ],
      parentLinks: [
        { parentId: '1', childId: '4', kind: 'adoptive' },
        { parentId: '2', childId: '4', kind: 'biological' },
        { parentId: '3', childId: '4', kind: 'biological' },
      ],
      partnerships: [],
    }
    const families = buildFamilies(tree).map((f) => [f.husb, f.wife].filter(Boolean).sort().join('+'))
    expect(families.sort()).toEqual(['1', '2+3'])
    const plan = roundTrip(tree)
    const name = keyOf(plan)
    expect(plan.parentLinks.map((l) => `${name(l.parentKey)}:${l.kind}`).sort()).toEqual(['Adopter:adoptive', 'Father:biological', 'Mother:biological'])
  })

  it('doesn’t turn parents who aren’t partners into a couple when its own file comes back', () => {
    const coParents: GedcomTree = {
      people: TREE.people,
      parentLinks: TREE.parentLinks.filter((l) => l.childId === '3'),
      partnerships: [],
    }
    expect(buildGedcom(coParents, full)).toContain('1 _NOPARTNERSHIP Y')
    expect(roundTrip(coParents).partnerships).toEqual([])
    // A member's file leaves out Usha's parents' divorce; they stay her parents but not a couple.
    const member = { ...TREE, partnerships: TREE.partnerships.filter((p) => p.endReason !== 'divorce') }
    const plan = roundTrip(member)
    const name = keyOf(plan)
    expect(plan.partnerships.map((p) => [name(p.aKey), name(p.bKey)].sort().join('&'))).not.toContain('Lakshmi&Mohan')
    expect(plan.partnerships).toHaveLength(4)
  })

  it('keeps a second partnership between the same two people', () => {
    const tree: GedcomTree = {
      people: TREE.people,
      parentLinks: TREE.parentLinks.filter((l) => l.childId === '3'),
      partnerships: [
        { aId: '1', bId: '2', order: 1, start: year('1950'), end: year('1960'), endReason: 'divorce' },
        { aId: '1', bId: '2', order: 2, start: year('1965') },
      ],
    }
    const families = buildFamilies(tree)
    expect(families.map((f) => f.partnership?.start?.value)).toEqual(['1950', '1965'])
    // The children stay with the couple's first family.
    expect(families.map((f) => f.children.length)).toEqual([1, 0])
    const text = buildGedcom(tree, full)
    expect(text.match(/^1 MARR/gm)).toHaveLength(2)
    expect(text.match(/^1 FAMS/gm)).toHaveLength(4)
  })

  it('reads our underscore tags only from our own files', () => {
    const file = ['0 HEAD', '1 SOUR OTHER_APP', '0 @A@ INDI', '0 @B@ INDI', '0 @F1@ FAM', '1 HUSB @A@', '1 WIFE @B@', '1 _NOPARTNERSHIP Y'].join('\n')
    expect(planGedcom(file, t).partnerships).toHaveLength(1)
  })

  it('reads a couple written as two husbands or two wives', () => {
    const file = [
      '0 HEAD',
      '0 @A@ INDI',
      '1 NAME Anand',
      '1 SEX M',
      '0 @B@ INDI',
      '1 NAME Bharat',
      '1 SEX M',
      '0 @C@ INDI',
      '1 NAME Chitra',
      '0 @F1@ FAM',
      '1 HUSB @A@',
      '1 HUSB @B@',
      '1 CHIL @C@',
      '2 _FREL Adopted',
      '1 MARR',
      '2 DATE 2015',
      '0 @D@ INDI',
      '0 @E@ INDI',
      '0 @G@ INDI',
      '0 @F2@ FAM',
      '1 WIFE @D@',
      '1 WIFE @E@',
      '1 HUSB @G@',
    ].join('\n')
    const plan = planGedcom(file, t)
    expect(plan.parentLinks).toEqual([
      { parentKey: '@A@', childKey: '@C@', kind: 'adoptive' },
      { parentKey: '@B@', childKey: '@C@', kind: 'adoptive' },
    ])
    expect(plan.partnerships).toEqual([expect.objectContaining({ aKey: '@A@', bKey: '@B@', start: year('2015') })])
    expect(plan.warnings).toEqual([t('gedcom.tooManyParents', { where: t('gedcom.where', { line: '20', xref: '@F2@' }) })])
  })

  it('takes the very old to have died, like the spreadsheet import', () => {
    const file = (born: number) => ['0 HEAD', '0 @A@ INDI', '1 BIRT', `2 DATE ${born}`].join('\n')
    const now = new Date('2026-11-10')
    expect(planGedcom(file(2026 - OLDEST_LIVING - 1), t, now).people[0].isLiving).toBe(false)
    expect(planGedcom(file(2026 - OLDEST_LIVING + 1), t, now).people[0].isLiving).toBe(true)
  })

  it('escapes text that starts with @', () => {
    const tree: GedcomTree = { people: [{ id: '1', givenName: 'Ravi', gender: 'male', nicknames: ['@ravi'], isLiving: false, occupation: '@home' }], parentLinks: [], partnerships: [] }
    const text = buildGedcom(tree, full)
    expect(text).toContain('1 OCCU @@home')
    expect(text).toContain('2 NICK @@ravi')
    expect(roundTrip(tree).people[0]).toMatchObject({ occupation: '@home', nicknames: ['@ravi'] })
  })

  it('refuses a file that isn’t GEDCOM, and an ancestry loop', () => {
    expect(planGedcom('key,given_name\n', t).errors).toEqual([t('gedcom.notGedcom')])
    const loop = ['0 HEAD', '0 @A@ INDI', '0 @B@ INDI', '0 @F1@ FAM', '1 HUSB @A@', '1 CHIL @B@', '0 @F2@ FAM', '1 HUSB @B@', '1 CHIL @A@'].join('\n')
    expect(planGedcom(loop, t).errors).toHaveLength(2)
  })
})
