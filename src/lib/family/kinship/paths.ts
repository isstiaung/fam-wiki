import { neighbours, siblingsOf, type FamilyGraph } from '../graph'

export type StepKind = 'parent' | 'child' | 'sibling' | 'partner'

export interface Step {
  kind: StepKind
  /** The person this step arrives at. */
  to: string
}

export interface FindPathsOptions {
  /** How many steps longer than the shortest path an alternative may be. */
  slack?: number
  maxSteps?: number
  maxPaths?: number
}

function steps(graph: FamilyGraph, id: string): Step[] {
  return [
    ...(graph.parents.get(id) ?? []).map((to) => ({ kind: 'parent' as const, to })),
    ...(graph.children.get(id) ?? []).map((to) => ({ kind: 'child' as const, to })),
    ...siblingsOf(graph, id).map((to) => ({ kind: 'sibling' as const, to })),
    ...(graph.partners.get(id) ?? []).map((to) => ({ kind: 'partner' as const, to })),
  ]
}

/** Shortest number of steps from every reachable person to `target`. */
function distancesTo(graph: FamilyGraph, target: string, limit: number): Map<string, number> {
  const dist = new Map([[target, 0]])
  let frontier = [target]
  for (let d = 1; d <= limit && frontier.length; d++) {
    const next: string[] = []
    for (const id of frontier) {
      for (const n of neighbours(graph, id)) {
        if (!dist.has(n)) {
          dist.set(n, d)
          next.push(n)
        }
      }
    }
    frontier = next
  }
  return dist
}

/**
 * Step pairs that only ever describe a detour: a parent's child is a sibling,
 * a child's parent is a co-parent, a sibling's sibling or parent is our own,
 * a child's sibling is our own child, and a partner's partner is not kin.
 */
const DETOUR: Partial<Record<StepKind, StepKind[]>> = {
  parent: ['child'],
  child: ['parent', 'sibling'],
  sibling: ['sibling', 'parent'],
  partner: ['partner'],
}

/**
 * All the ways `from` is related to `to`, as step sequences.
 *
 * The family graph can contain loops, so one person can be reachable by two
 * routes or more. We enumerate simple paths up to the shortest length plus
 * `slack`, skip DETOUR step pairs, and drop any path with a shortcut: two
 * non-consecutive people on it who are directly related. The one exception
 * is the viewer and target themselves (a second, longer route to someone the
 * viewer is directly linked to is kept), but only for routes with no partner
 * step, so your son is never also "wife's son".
 */
export function findPaths(
  graph: FamilyGraph,
  from: string,
  to: string,
  { slack = 2, maxSteps = 10, maxPaths = 50 }: FindPathsOptions = {},
): Step[][] {
  if (from === to) return [[]]

  const dist = distancesTo(graph, to, maxSteps)
  const shortest = dist.get(from)
  if (shortest === undefined) return []
  const limit = Math.min(shortest + slack, maxSteps)

  const adjacency = new Map<string, Set<string>>()
  const adjacent = (a: string, b: string) => {
    let set = adjacency.get(a)
    if (!set) adjacency.set(a, (set = neighbours(graph, a)))
    return set.has(b)
  }

  const results: Step[][] = []
  const nodes = [from]
  const path: Step[] = []

  const walk = (id: string) => {
    if (results.length >= maxPaths) return
    if (id === to) {
      results.push([...path])
      return
    }
    const prevKind = path.at(-1)?.kind
    for (const step of steps(graph, id)) {
      const remaining = dist.get(step.to)
      if (remaining === undefined || path.length + 1 + remaining > limit) continue
      if (nodes.includes(step.to)) continue
      if (prevKind && DETOUR[prevKind]?.includes(step.kind)) continue

      const bloodOnly = step.kind !== 'partner' && path.every((s) => s.kind !== 'partner')
      const shortcut = nodes
        .slice(0, -1)
        .some(
          (earlier, i) =>
            adjacent(earlier, step.to) && !(i === 0 && step.to === to && bloodOnly),
        )
      if (shortcut) continue

      nodes.push(step.to)
      path.push(step)
      walk(step.to)
      path.pop()
      nodes.pop()
    }
  }

  walk(from)
  return results
}
