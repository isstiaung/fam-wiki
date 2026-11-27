import { describe, expect, it } from 'vitest'

import type { Gender, ParentKind } from '@/lib/family/types'
import {
  appendArticle,
  compareFields,
  MAX_MERGE_WRITES,
  mergedData,
  planMerge,
  suggest,
  type MergeContext,
  type MergePerson,
  type PartnershipRow,
} from '@/lib/merge/plan'
import { t } from './translator'

const year = (value: string, circa = false) => ({
  value,
  precision: value.length === 4 ? ('year' as const) : value.length === 7 ? ('month' as const) : ('day' as const),
  circa,
})

/** A small family to merge in; ids are handed out in order. */
function family() {
  const ctx: MergeContext = {
    kept: { id: 0, givenName: '' },
    removed: { id: 0, givenName: '' },
    people: [],
    parentLinks: [],
    partnerships: [],
    entries: [],
    articles: [],
    messages: [],
    accounts: [],
    submissions: [],
    pending: [],
  }
  const people = new Map<number, MergePerson>()
  let next = 1
  return {
    ctx,
    person(name: string, gender: Gender = 'male', extra: Partial<MergePerson> = {}) {
      const id = next++
      people.set(id, { id, givenName: name, displayName: name, gender, ...extra })
      ctx.people.push({ id, name, gender })
      return id
    },
    parent(parent: number, child: number, kind: ParentKind = 'biological') {
      const id = next++
      ctx.parentLinks.push({ id, parent, child, kind })
      return id
    },
    partners(a: number, b: number, extra: Partial<PartnershipRow> = {}) {
      const id = next++
      ctx.partnerships.push({ id, a, b, ...extra })
      return id
    },
    plan(kept: number, removed: number, choices = {}) {
      ctx.kept = people.get(kept)!
      ctx.removed = people.get(removed)!
      return planMerge(ctx, choices, t)
    },
  }
}

describe('choosing values', () => {
  it('suggests the more precise of two dates that agree', () => {
    expect(suggest('birth', year('1958'), year('1958-04-12'))).toEqual({ suggested: 'removed', differs: true, conflict: false })
    expect(suggest('birth', year('1958-04'), year('1958'))).toEqual({ suggested: 'kept', differs: true, conflict: false })
    // A decade is less precise than a year in it.
    expect(suggest('birth', { value: '1950', precision: 'decade', circa: false }, year('1955')).suggested).toBe('removed')
    // An exact year beats an approximate one.
    expect(suggest('birth', year('1958', true), year('1959')).suggested).toBe('removed')
  })

  it('flags dates that can’t both be right, and keeps the staying person’s', () => {
    expect(suggest('birth', year('1958'), year('1962'))).toEqual({ suggested: 'kept', differs: true, conflict: true })
    // c. 1958 reaches 1960, so 1960 isn't a contradiction.
    expect(suggest('death', year('1958', true), year('1960')).conflict).toBe(false)
  })

  it('takes whichever is filled in', () => {
    expect(suggest('nativePlace', null, 'Madurai')).toEqual({ suggested: 'removed', differs: true, conflict: false })
    expect(suggest('birth', year('1958'), null)).toEqual({ suggested: 'kept', differs: true, conflict: false })
    expect(suggest('gender', 'unknown', 'female').suggested).toBe('removed')
    expect(suggest('photo', null, 7).suggested).toBe('removed')
  })

  it('prefers fuller text, and flags different words', () => {
    expect(suggest('displayName', 'Ravi', 'Ravi Kumar')).toEqual({ suggested: 'removed', differs: true, conflict: false })
    expect(suggest('nativePlace', 'Madurai', 'Chennai')).toEqual({ suggested: 'kept', differs: true, conflict: true })
    expect(suggest('gender', 'male', 'female')).toEqual({ suggested: 'kept', differs: true, conflict: true })
    expect(suggest('nakshatram', 'ashwini', 'rohini').conflict).toBe(true)
  })

  it('prefers a recorded death and a real person over the defaults', () => {
    expect(suggest('isLiving', true, false).suggested).toBe('removed')
    expect(suggest('isLiving', false, true).suggested).toBe('kept')
    expect(suggest('isPlaceholder', true, false).suggested).toBe('removed')
  })

  it('applies the admin’s choices and writes only what changes, nicknames combined', () => {
    const kept: MergePerson = {
      id: 1,
      givenName: 'Ravi',
      displayName: 'Ravi',
      gender: 'male',
      birth: { value: '1955', precision: 'year' },
      nativePlace: 'Madurai',
      nicknames: [{ name: 'Babu' }],
    }
    const removed: MergePerson = {
      id: 2,
      givenName: 'Ravi',
      displayName: 'Ravi Kumar',
      gender: 'male',
      birth: { value: '1955-03-02', precision: 'day' },
      nativePlace: 'Chennai',
      occupation: 'Engineer',
      nicknames: [{ name: 'babu' }, { name: 'Ravi anna' }],
      placesLived: [{ place: 'Delhi', years: '1980s' }],
    }
    const rows = compareFields(kept, removed, { displayName: 'kept', nativePlace: 'removed' })
    expect(rows.find((r) => r.field === 'nativePlace')).toMatchObject({ pick: 'removed', suggested: 'kept', conflict: true })
    expect(mergedData(kept, removed, rows)).toEqual({
      birth: { value: '1955-03-02', precision: 'day', circa: false },
      nativePlace: 'Chennai',
      occupation: 'Engineer',
      nicknames: [{ name: 'Babu' }, { name: 'Ravi anna' }],
      placesLived: [{ place: 'Delhi', years: '1980s' }],
    })
  })
})

describe('the merge plan', () => {
  it('moves the duplicate’s links, dropping ones the kept person already has', () => {
    const f = family()
    const [dad, mum] = [f.person('Venkatesan'), f.person('Kamakshi', 'female')]
    const kumar = f.person('Kumar')
    const copy = f.person('Kumar')
    const wife = f.person('Kamala', 'female')
    const [arjun, priya] = [f.person('Arjun'), f.person('Priya', 'female')]
    f.parent(dad, kumar)
    f.parent(mum, kumar)
    const sharedDad = f.parent(dad, copy) // both already recorded
    const sharedMum = f.parent(mum, copy, 'adoptive')
    f.parent(kumar, arjun)
    const copyArjun = f.parent(copy, arjun)
    const copyPriya = f.parent(copy, priya)
    const marriage = f.partners(kumar, wife)
    const copyMarriage = f.partners(wife, copy, { start: { value: '1983', precision: 'year' }, order: 1 })

    const plan = f.plan(kumar, copy)
    expect(plan.errors).toEqual([])
    expect(plan.dropLinks.map((l) => l.id).sort()).toEqual([sharedDad, sharedMum, copyArjun].sort())
    expect(plan.links).toEqual([{ id: copyPriya, field: 'parent' }])
    expect(plan.dropPartnerships).toEqual([
      { row: expect.objectContaining({ id: copyMarriage }), into: marriage, fill: { start: { value: '1983', precision: 'year' }, order: 1 } },
    ])
    // Kamakshi is a birth parent on one record and adoptive on the other.
    expect(plan.warnings).toEqual([expect.stringContaining('Both record Kamakshi as Kumar’s parent, as a birth parent and as an adoptive parent')])
  })

  it('re-points partnerships, entries, discussion, accounts and Tell the wiki', () => {
    const f = family()
    const kumar = f.person('Kumar')
    const copy = f.person('Kumar')
    const wife = f.person('Kamala', 'female')
    const paati = f.person('Kamakshi', 'female')
    const marriage = f.partners(copy, wife)
    f.ctx.entries = [
      { id: 100, subjects: [copy, kumar], sourcePerson: null },
      { id: 101, subjects: [paati, copy], sourcePerson: copy },
    ]
    f.ctx.messages = [200, 201]
    f.ctx.accounts = [
      { id: 300, email: 'kumar@example.com', person: copy, requestedPerson: null },
      { id: 301, email: 'priya@example.com', person: null, requestedPerson: copy },
    ]
    f.ctx.submissions = [
      { id: 400, about: [copy, kumar], toldBy: copy, proposal: { people: [{ ref: 'p1', existingId: copy }] } },
      { id: 401, about: [], toldBy: null, applied: { changeSet: 'tell-x', updated: [{ collection: 'people', id: copy }] } },
    ]

    const plan = f.plan(kumar, copy)
    expect(plan.errors).toEqual([])
    expect(plan.partnerships).toEqual([{ id: marriage, field: 'personA' }])
    expect(plan.entries).toEqual([
      { id: 100, subjects: [kumar], sourcePerson: null },
      { id: 101, subjects: [paati, kumar], sourcePerson: kumar },
    ])
    expect(plan.messages).toEqual([200, 201])
    expect(plan.accounts).toEqual([
      { id: 300, data: { person: kumar } },
      { id: 301, data: { requestedPerson: kumar } },
    ])
    // Priya asked to be the copy, whose account is Kumar's now.
    expect(plan.warnings).toEqual([expect.stringContaining('priya@example.com asked to be Kumar')])
    expect(plan.submissions).toEqual([
      { id: 400, data: { about: [kumar], toldBy: kumar, proposal: { people: [{ ref: 'p1', existingId: kumar }] } } },
      { id: 401, data: { applied: { changeSet: 'tell-x', updated: [{ collection: 'people', id: kumar }] } } },
    ])
  })

  it('moves a lone article, and appends by default when both have one', () => {
    const f = family()
    const [kumar, copy] = [f.person('Kumar'), f.person('Kumar')]
    f.ctx.articles = [{ id: 9, person: copy }]
    expect(f.plan(kumar, copy).article).toEqual({ kind: 'move', id: 9 })
    f.ctx.articles.push({ id: 8, person: kumar })
    expect(f.plan(kumar, copy).article).toEqual({ kind: 'both', keptId: 8, removedId: 9, choice: 'append' })
    expect(f.plan(kumar, copy, { article: 'removed' }).article).toMatchObject({ choice: 'removed' })
  })

  it('appends the duplicate’s article under a heading', () => {
    const para = (text: string) => ({ type: 'paragraph', children: [{ type: 'text', text }] })
    const body = appendArticle({ root: { type: 'root', children: [para('Kept')] } }, { root: { children: [para('Other')] } }, 'From the page for Kumar')
    expect((body as { root: { children: { type: string }[] } }).root.children.map((c) => c.type)).toEqual(['paragraph', 'heading', 'paragraph'])
    expect(JSON.stringify(body)).toContain('From the page for Kumar')
    // Nothing to add: unchanged.
    const kept = { root: { children: [para('Kept')] } }
    expect(appendArticle(kept, null, 'x')).toBe(kept)
  })

  it('allows a merge inside a loop in the graph', () => {
    // top ─┬─ a ── p1 ─┬─ (partners)      A second B came in with an import.
    //      └─ b ── p2 ─┘
    const f = family()
    const top = f.person('Top')
    const [a, b] = [f.person('A', 'female'), f.person('B')]
    const a2 = f.person('A2')
    const [p1, p2] = [f.person('P1'), f.person('P2', 'female')]
    const copy = f.person('B')
    f.parent(top, a)
    f.parent(top, b)
    f.parent(a2, p1)
    f.parent(a, p1)
    f.parent(b, p2)
    f.partners(p1, p2)
    f.parent(top, copy)
    const copyLink = f.parent(copy, p2)
    const copyChild = f.person('B3', 'female')
    f.parent(copy, copyChild)

    const plan = f.plan(b, copy)
    expect(plan.errors).toEqual([])
    expect(plan.dropLinks.map((l) => l.id)).toContain(copyLink)

    // The same loop, merging a copy of P2 who has the same two links.
    const p2Copy = f.person('P2', 'female')
    f.partners(p1, p2Copy)
    f.parent(b, p2Copy)
    expect(f.plan(p2, p2Copy).errors).toEqual([])
  })

  describe('refuses an impossible tree', () => {
    it('when one is the other’s parent or partner', () => {
      const f = family()
      const [a, b] = [f.person('Kumar'), f.person('Kumar')]
      f.parent(a, b)
      expect(f.plan(a, b).errors).toEqual([expect.stringContaining('Kumar is recorded as Kumar’s parent')])
      f.ctx.parentLinks = []
      f.partners(b, a)
      expect(f.plan(a, b).errors).toEqual([expect.stringContaining('recorded as partners')])
    })

    it('when someone would become their own ancestor', () => {
      const f = family()
      const [thatha, kumar, arjun] = [f.person('Venkatesan'), f.person('Kumar'), f.person('Arjun')]
      f.parent(thatha, kumar)
      f.parent(kumar, arjun)
      // "Arjun" entered again, wrongly, as Venkatesan's father.
      const wrong = f.person('Arjun')
      f.parent(wrong, thatha)
      expect(f.plan(arjun, wrong).errors).toEqual([
        'Arjun is recorded as an ancestor of Arjun: merging them would make Arjun their own ancestor. Check those parent links first.',
      ])
    })

    it('when someone would have more than two birth parents, or two birth fathers', () => {
      const f = family()
      const [dad, mum, otherDad] = [f.person('Kumar'), f.person('Kamala', 'female'), f.person('Raman')]
      const [arjun, copy] = [f.person('Arjun'), f.person('Arjun')]
      f.parent(dad, arjun)
      f.parent(mum, arjun)
      f.parent(otherDad, copy)
      expect(f.plan(arjun, copy).errors).toEqual([expect.stringContaining('Arjun would have 3 birth parents (Kumar, Kamala, Raman)')])

      f.ctx.parentLinks = f.ctx.parentLinks.filter((l) => l.parent !== mum)
      expect(f.plan(arjun, copy).errors).toEqual([expect.stringContaining('Arjun would have two birth fathers (Kumar, Raman)')])

      // An adoptive father alongside the birth parents is fine.
      f.ctx.parentLinks.find((l) => l.parent === otherDad)!.kind = 'adoptive'
      expect(f.plan(arjun, copy).errors).toEqual([])
    })

    it('when the kept person’s chosen gender would give a child two birth mothers', () => {
      const f = family()
      const [mum, child] = [f.person('Kamala', 'female'), f.person('Arjun')]
      const [parent, copy] = [f.person('Kumar', 'unknown'), f.person('Kumar', 'female')]
      f.parent(mum, child)
      f.parent(parent, child)
      // The copy says female and would be suggested (the other's gender is unknown).
      expect(f.plan(parent, copy).errors).toEqual([expect.stringContaining('two birth mothers')])
      expect(f.plan(parent, copy, { fields: { gender: 'kept' } }).errors).toEqual([])
    })

    it('when a partnership would join two people who are also siblings', () => {
      // The copy is really someone else with the same name: X's sibling is the copy's partner.
      const f = family()
      const top = f.person('Top')
      const [x, y] = [f.person('X'), f.person('Y', 'female')]
      const copy = f.person('X')
      f.parent(top, x)
      f.parent(top, y)
      f.partners(copy, y)
      expect(f.plan(x, copy).errors).toEqual([expect.stringContaining('X and Y would be recorded as partners and also as siblings')])
    })

    it('but not for problems the family already had', () => {
      const f = family()
      const [a, b, c] = [f.person('Ravi'), f.person('Raman'), f.person('Kamala', 'female')]
      const [arjun, copy] = [f.person('Arjun'), f.person('Arjun')]
      for (const p of [a, b, c]) f.parent(p, arjun)
      expect(f.plan(arjun, copy).errors).toEqual([])
    })
  })

  describe('where a re-import finds them', () => {
    const imported = { importSource: 'Family sheet', importKey: 'ravi', importedValues: { givenName: 'Ravi', occupation: 'Engineer' } }

    it('moves the duplicate’s sheet name, key and remembered values to a hand-made record', () => {
      const f = family()
      const byHand = f.person('Ravi')
      const fromSheet = f.person('Ravi', 'male', imported)
      const plan = f.plan(byHand, fromSheet)
      expect(plan.data).toMatchObject(imported)
      expect(plan.warnings).toEqual([])
    })

    it('changes nothing when the duplicate wasn’t imported, or the staying record is the imported one', () => {
      const f = family()
      const fromSheet = f.person('Ravi', 'male', imported)
      const byHand = f.person('Ravi')
      const plan = f.plan(fromSheet, byHand)
      expect(Object.keys(plan.data)).toEqual([])
      expect(plan.warnings).toEqual([])
    })

    it('warns when both were imported: the duplicate’s row would be added again', () => {
      const f = family()
      const one = f.person('Ravi', 'male', imported)
      const two = f.person('Ravi', 'male', { importSource: 'Cousins sheet', importKey: 'r1', importedValues: {} })
      const plan = f.plan(one, two)
      expect(plan.data).not.toHaveProperty('importKey')
      expect(plan.warnings).toEqual([
        'Ravi was imported from “Cousins sheet” (key r1), and Ravi already belongs to “Family sheet”. A record can follow one sheet row only: remove r1 from “Cousins sheet”, or importing it again will add them back.',
      ])
    })
  })

  it('refuses while changes involving them wait for review', () => {
    const f = family()
    const [a, b] = [f.person('Kumar'), f.person('Kumar')]
    f.ctx.pending = [{ collection: 'entries', id: '5', title: 'Wedding photo' }]
    expect(f.plan(a, b).errors).toEqual([expect.stringContaining('A change involving them is waiting for review (Wedding photo)')])
  })

  it('refuses two accounts for one person, and more writes than a request can make', () => {
    const f = family()
    const [a, b] = [f.person('Kumar'), f.person('Kumar')]
    f.ctx.accounts = [
      { id: 1, email: 'a@example.com', person: a, requestedPerson: null },
      { id: 2, email: 'b@example.com', person: b, requestedPerson: null },
    ]
    expect(f.plan(a, b).errors).toEqual([expect.stringContaining('Both have an account')])

    f.ctx.accounts = []
    f.ctx.messages = Array.from({ length: MAX_MERGE_WRITES }, (_, i) => i + 1000)
    expect(f.plan(a, b).errors).toEqual([expect.stringContaining(`would change ${MAX_MERGE_WRITES + 2} records`)])
  })
})
