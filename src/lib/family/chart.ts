import type { FamilyData, ParentKind } from './types'

/** family-chart's person shape. */
export interface ChartDatum {
  id: string
  data: { gender: 'M' | 'F'; name: string; label: string; unknownGender?: boolean }
  rels: { parents: string[]; spouses: string[]; children: string[] }
}

/** Which parents count first when someone has more than two. */
const PARENT_PRIORITY: ParentKind[] = ['adoptive', 'biological', 'guardian', 'step']

/**
 * The (at most two) parents who raised someone: adoptive before birth,
 * guardian, then step. Used by the tree and when adding a sibling.
 */
export function raisingParents(links: { parentId: string; kind: ParentKind }[]): string[] {
  return [...links]
    .sort((a, b) => PARENT_PRIORITY.indexOf(a.kind) - PARENT_PRIORITY.indexOf(b.kind))
    .map((l) => l.parentId)
    .filter((id, i, all) => all.indexOf(id) === i)
    .slice(0, 2)
}

/**
 * Convert the (already visibility-filtered) family graph for family-chart,
 * which draws at most two parents per person and needs every relationship
 * listed on both sides. Extra parents (step, or birth parents alongside
 * adoptive ones) stay on the person's page; the tree shows the two who
 * raised them.
 */
export function toChartData(
  family: FamilyData,
  names: Map<string, string>,
  labels: Map<string, string> = new Map(),
): ChartDatum[] {
  const byChild = new Map<string, { parentId: string; kind: ParentKind }[]>()
  for (const link of family.parentLinks) {
    byChild.set(link.childId, [...(byChild.get(link.childId) ?? []), link])
  }

  const parents = new Map<string, string[]>()
  for (const [childId, links] of byChild) parents.set(childId, raisingParents(links))

  const children = new Map<string, string[]>()
  for (const [childId, ps] of parents) {
    for (const p of ps) children.set(p, [...(children.get(p) ?? []), childId])
  }

  const spouses = new Map<string, string[]>()
  for (const { aId, bId } of family.partnerships) {
    spouses.set(aId, [...(spouses.get(aId) ?? []), bId])
    spouses.set(bId, [...(spouses.get(bId) ?? []), aId])
  }

  const known = new Set(family.people.map((p) => p.id))
  const keep = (ids: string[] = []) => ids.filter((id) => known.has(id))

  return family.people.map((p) => ({
    id: p.id,
    data: {
      // family-chart only knows M and F; unknown is flagged for styling.
      gender: p.gender === 'female' ? 'F' : 'M',
      ...(p.gender === 'unknown' ? { unknownGender: true } : {}),
      name: names.get(p.id) ?? '?',
      label: labels.get(p.id) ?? '',
    },
    rels: {
      parents: keep(parents.get(p.id)),
      spouses: keep(spouses.get(p.id)),
      children: keep(children.get(p.id)),
    },
  }))
}
