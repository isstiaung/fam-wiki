import { describe, expect, it } from 'vitest'

import { toChartData } from '@/lib/family/chart'
import type { FamilyData } from '@/lib/family/types'
import { visibleFamily } from '@/lib/family/visibility'
import { sampleFamilyData, samplePeople } from '@/seed/sampleFamily'

const names = new Map(samplePeople.map((p) => [p.key, p.givenName]))
const byId = (data: ReturnType<typeof toChartData>) => new Map(data.map((d) => [d.id, d]))

/**
 * A graph with a loop: `c` reaches `top` by two routes, one through each parent.
 *
 *   top ─┬─ a ── p1 ─┬─ c
 *        └─ b ── p2 ─┘
 */
function looped(): FamilyData {
  const link = (parentId: string, childId: string) => ({ parentId, childId, kind: 'biological' as const })
  return {
    people: ['top', 'a', 'b', 'p1', 'p2', 'c'].map((id, i) => ({ id, gender: i % 2 ? ('female' as const) : ('male' as const) })),
    parentLinks: [link('top', 'a'), link('top', 'b'), link('a', 'p1'), link('b', 'p2'), link('p1', 'c'), link('p2', 'c')],
    partnerships: [{ aId: 'p1', bId: 'p2' }],
  }
}

describe('toChartData', () => {
  it('lists every relationship on both sides', () => {
    const data = byId(toChartData(visibleFamily(sampleFamilyData(), 'member'), names))
    for (const d of data.values()) {
      for (const p of d.rels.parents) expect(data.get(p)!.rels.children).toContain(d.id)
      for (const c of d.rels.children) expect(data.get(c)!.rels.parents).toContain(d.id)
      for (const s of d.rels.spouses) expect(data.get(s)!.rels.spouses).toContain(d.id)
    }
  })

  it('draws at most two parents, preferring the ones who raised them', () => {
    // Admins see Bala's birth parents and adoptive parents: four in all.
    const data = byId(toChartData(sampleFamilyData(), names))
    expect(data.get('bala')!.rels.parents.sort()).toEqual(['geetha', 'suresh'])
    expect(data.get('lakshmi')!.rels.children).not.toContain('bala')
  })

  it('carries names and kinship labels for the cards', () => {
    const labels = new Map([['shankar', 'Maama']])
    const shankar = byId(toChartData(sampleFamilyData(), names, labels)).get('shankar')!
    expect(shankar.data).toMatchObject({ name: 'Shankar', label: 'Maama', gender: 'M' })
  })

  it('keeps a loop: both routes to the same person stay in the data', () => {
    const family = looped()
    const list = toChartData(visibleFamily(family, 'member'), new Map(family.people.map((p) => [p.id, p.id])))
    const data = byId(list)
    // p2 keeps both links: p1's partner, and b's child.
    expect(data.get('p1')!.rels.spouses).toEqual(['p2'])
    expect(data.get('p2')!.rels.parents).toEqual(['b'])
    expect(data.get('c')!.rels.parents.sort()).toEqual(['p1', 'p2'])
    // Everyone is listed once, top with both branches under it; family-chart draws the repeat.
    expect(list.map((d) => d.id).sort()).toEqual(['a', 'b', 'c', 'p1', 'p2', 'top'])
    expect(data.get('top')!.rels.children.sort()).toEqual(['a', 'b'])
    for (const d of data.values()) {
      for (const p of d.rels.parents) expect(data.get(p)!.rels.children).toContain(d.id)
      for (const s of d.rels.spouses) expect(data.get(s)!.rels.spouses).toContain(d.id)
    }
  })
})
