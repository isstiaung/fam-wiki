import { compareFuzzyDates } from './fuzzyDate'
import type { FamilyData, PersonNode } from './types'

export interface FamilyGraph {
  people: Map<string, PersonNode>
  parents: Map<string, string[]>
  children: Map<string, string[]>
  partners: Map<string, string[]>
}

function push(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key)
  if (!list) map.set(key, [value])
  else if (!list.includes(value)) list.push(value)
}

/** Index family records for traversal. Links to unknown people are ignored. */
export function buildGraph(data: FamilyData): FamilyGraph {
  const people = new Map(data.people.map((p) => [p.id, p]))
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  const partners = new Map<string, string[]>()

  for (const link of data.parentLinks) {
    if (!people.has(link.parentId) || !people.has(link.childId)) continue
    push(parents, link.childId, link.parentId)
    push(children, link.parentId, link.childId)
  }
  for (const p of data.partnerships) {
    if (!people.has(p.aId) || !people.has(p.bId) || p.aId === p.bId) continue
    push(partners, p.aId, p.bId)
    push(partners, p.bId, p.aId)
  }

  return { people, parents, children, partners }
}

/** People sharing at least one parent with `id` (full and half siblings). */
export function siblingsOf(graph: FamilyGraph, id: string): string[] {
  const result = new Set<string>()
  for (const parent of graph.parents.get(id) ?? []) {
    for (const child of graph.children.get(parent) ?? []) {
      if (child !== id) result.add(child)
    }
  }
  return [...result]
}

export function areSiblings(graph: FamilyGraph, a: string, b: string): boolean {
  const parentsOfB = graph.parents.get(b) ?? []
  return (graph.parents.get(a) ?? []).some((p) => parentsOfB.includes(p))
}

/**
 * Whether `a` is elder or younger than `b`. Uses birth dates first, then
 * birth order when the two are siblings. Undefined when we can't tell.
 */
export function compareAge(
  graph: FamilyGraph,
  a: string,
  b: string,
): 'elder' | 'younger' | undefined {
  const pa = graph.people.get(a)
  const pb = graph.people.get(b)
  if (!pa || !pb) return undefined

  const byDate = compareFuzzyDates(pa.birth, pb.birth)
  if (byDate === -1) return 'elder'
  if (byDate === 1) return 'younger'

  if (pa.birthOrder != null && pb.birthOrder != null && pa.birthOrder !== pb.birthOrder) {
    if (areSiblings(graph, a, b)) return pa.birthOrder < pb.birthOrder ? 'elder' : 'younger'
  }
  return undefined
}

/**
 * Whether `ancestor` is a parent, grandparent… of `id`. A family graph can
 * contain loops, but nobody can be their own ancestor.
 */
export function isAncestor(graph: FamilyGraph, ancestor: string, id: string): boolean {
  const seen = new Set<string>()
  const queue = [...(graph.parents.get(id) ?? [])]
  while (queue.length) {
    const next = queue.shift()!
    if (next === ancestor) return true
    if (seen.has(next)) continue
    seen.add(next)
    queue.push(...(graph.parents.get(next) ?? []))
  }
  return false
}

/** Everyone directly related to `id`: parents, children, siblings and partners. */
export function neighbours(graph: FamilyGraph, id: string): Set<string> {
  return new Set([
    ...(graph.parents.get(id) ?? []),
    ...(graph.children.get(id) ?? []),
    ...(graph.partners.get(id) ?? []),
    ...siblingsOf(graph, id),
  ])
}
