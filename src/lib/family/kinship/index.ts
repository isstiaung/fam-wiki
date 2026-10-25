import type { FamilyGraph } from '../graph'
import { describeInEnglish, describePath, lookupKeys } from './descriptor'
import { findPaths, type Step } from './paths'
import { TERMS, type Language, type Term, type TermTable } from './terms'

export type { Language, Term } from './terms'

export interface KinshipLabel {
  /** The table key that matched, or the full descriptor when nothing did. */
  key: string
  native: string
  latin?: string
  /** True when no term matched and `native` is a plain-English description. */
  fallback: boolean
  path: Step[]
}

export interface KinshipResult {
  self: boolean
  primary?: KinshipLabel
  /** Other ways the same person is related, closest first. */
  also: KinshipLabel[]
}

export interface KinshipOptions {
  /** Family-specific terms, e.g. { ta: { 'M.M': { native: 'அம்மம்மா', latin: 'Ammamma' } } }. */
  overrides?: Partial<Record<Language, TermTable>>
  maxAlternatives?: number
}

/**
 * Blood relations and a direct partner rank ahead of in-law paths; then the
 * closer relation wins, counting a sibling step as two (up to a parent and
 * down again).
 */
function rank(path: Step[]): [number, number, number] {
  const inLaw = path.length > 1 && path.some((s) => s.kind === 'partner') ? 1 : 0
  const degree = path.reduce((n, s) => n + (s.kind === 'sibling' ? 2 : 1), 0)
  return [inLaw, degree, path.length]
}

function compareRanks(a: Step[], b: Step[]): number {
  const ra = rank(a)
  const rb = rank(b)
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i]
  return 0
}

function label(
  graph: FamilyGraph,
  viewer: string,
  path: Step[],
  language: Language,
  overrides: TermTable | undefined,
): KinshipLabel {
  const descriptor = describePath(graph, viewer, path)
  const keys = lookupKeys(descriptor)
  // The family's own terms win at any level of detail, so search all of them
  // before the built-in table: an override on "F.Z.S" must beat a built-in "m:F.Z.S".
  for (const table of [overrides ?? {}, TERMS[language]]) {
    for (const key of keys) {
      const term: Term | undefined = table[key]
      if (term) return { key, native: term.native, latin: term.latin, fallback: false, path }
    }
  }
  return {
    key: keys[0],
    native: describeInEnglish(descriptor),
    fallback: true,
    path,
  }
}

/** How `target` is related to `viewer`, in the viewer's chosen language. */
export function kinship(
  graph: FamilyGraph,
  viewer: string,
  target: string,
  language: Language,
  { overrides, maxAlternatives = 2 }: KinshipOptions = {},
): KinshipResult {
  if (viewer === target) return { self: true, also: [] }

  const paths = findPaths(graph, viewer, target).sort(compareRanks)
  const labels: KinshipLabel[] = []
  for (const path of paths) {
    const next = label(graph, viewer, path, language, overrides?.[language])
    if (!labels.some((l) => l.native === next.native)) labels.push(next)
    if (labels.length > maxAlternatives) break
  }

  const [primary, ...also] = labels
  return { self: false, primary, also }
}
