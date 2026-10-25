import { compareAge, type FamilyGraph } from '../graph'
import type { Step } from './paths'

/**
 * A relationship written as a chain of steps from the viewer, e.g. "F.eB"
 * (father's elder brother) or "M.B.D" (mother's brother's daughter).
 *
 * Tokens: F M P (parent), S D C (child), H W Sp (partner), B Z Sib (sibling).
 * Sibling tokens carry e/y when we know whether the sibling is elder or younger
 * than the previous person on the path. Term tables key on these.
 */
export interface Descriptor {
  tokens: string[]
  /** The viewer's gender, for languages whose terms depend on it. */
  egoGender?: 'm' | 'f'
  /**
   * For same-generation relatives reached in more than one step (cousins,
   * siblings-in-law): whether they are elder or younger than the viewer.
   */
  egoAge?: 'e' | 'y'
}

const GENERATION: Record<string, number> = { F: 1, M: 1, P: 1, S: -1, D: -1, C: -1 }

function token(graph: FamilyGraph, step: Step, prev: string): string {
  const gender = graph.people.get(step.to)?.gender
  const pick = (male: string, female: string, unknown: string) =>
    gender === 'male' ? male : gender === 'female' ? female : unknown

  switch (step.kind) {
    case 'parent':
      return pick('F', 'M', 'P')
    case 'child':
      return pick('S', 'D', 'C')
    case 'partner':
      return pick('H', 'W', 'Sp')
    case 'sibling': {
      const age = compareAge(graph, step.to, prev)
      const prefix = age === 'elder' ? 'e' : age === 'younger' ? 'y' : ''
      return prefix + pick('B', 'Z', 'Sib')
    }
  }
}

/** A relative of the viewer's own generation reached in more than one step (a cousin, a sibling-in-law). */
export function isSameGeneration(d: Descriptor, path: Step[]): boolean {
  return path.length > 1 && d.tokens.reduce((sum, t) => sum + (GENERATION[t] ?? 0), 0) === 0
}

export function describePath(graph: FamilyGraph, viewer: string, path: Step[]): Descriptor {
  const tokens: string[] = []
  let prev = viewer
  for (const step of path) {
    tokens.push(token(graph, step, prev))
    prev = step.to
  }

  const descriptor: Descriptor = { tokens }

  const gender = graph.people.get(viewer)?.gender
  if (gender === 'male') descriptor.egoGender = 'm'
  if (gender === 'female') descriptor.egoGender = 'f'

  if (isSameGeneration(descriptor, path)) {
    const age = compareAge(graph, prev, viewer)
    if (age === 'elder') descriptor.egoAge = 'e'
    if (age === 'younger') descriptor.egoAge = 'y'
  }

  return descriptor
}

/**
 * Lookup keys from most to least specific. A key looks like "m:F.Z.S|e":
 * optional viewer gender, the tokens, optional age relative to the viewer.
 * Elder/younger on sibling tokens is dropped first-to-last as we generalise,
 * then the viewer-age marker, then the viewer gender.
 */
export function lookupKeys(d: Descriptor): string[] {
  const variants: string[][] = [d.tokens]
  d.tokens.forEach((t, i) => {
    if (!/^[ey]/.test(t)) return
    for (const v of [...variants]) {
      const copy = [...v]
      copy[i] = t.slice(1)
      variants.push(copy)
    }
  })
  variants.sort((a, b) => generalised(a, d.tokens) - generalised(b, d.tokens))

  const keys: string[] = []
  for (const tokens of variants) {
    const path = tokens.join('.')
    for (const age of d.egoAge ? [d.egoAge, undefined] : [undefined]) {
      for (const gender of d.egoGender ? [d.egoGender, undefined] : [undefined]) {
        keys.push(`${gender ? gender + ':' : ''}${path}${age ? '|' + age : ''}`)
      }
    }
  }
  return [...new Set(keys)]
}

function generalised(variant: string[], original: string[]): number {
  return variant.reduce((n, t, i) => n + (t === original[i] ? 0 : 1), 0)
}

const PHRASE: Record<string, string> = {
  F: 'father',
  M: 'mother',
  P: 'parent',
  S: 'son',
  D: 'daughter',
  C: 'child',
  H: 'husband',
  W: 'wife',
  Sp: 'spouse',
  B: 'brother',
  Z: 'sister',
  Sib: 'sibling',
}

/** Plain-English fallback such as "father's elder brother's son (older than you)". */
export function describeInEnglish(d: Descriptor): string {
  const words = d.tokens.map((t) => {
    const age = t.startsWith('e') ? 'elder ' : t.startsWith('y') ? 'younger ' : ''
    return age + PHRASE[age ? t.slice(1) : t]
  })
  const age =
    d.egoAge === 'e' ? ' (older than you)' : d.egoAge === 'y' ? ' (younger than you)' : ''
  return words.join("'s ") + age
}
