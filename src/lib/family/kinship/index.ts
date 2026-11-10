import type { FamilyGraph } from '../graph'
import { describeInEnglish, describePath, isSameGeneration, lookupKeys, type Descriptor } from './descriptor'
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
  /**
   * Set when the right word depends on who is older and we can't tell (no
   * birth dates or birth order): `native` then offers both, "பெரியப்பா / சித்தப்பா",
   * and adding `person`'s age relative to `than` would settle it.
   */
  ageUnknown?: { person: string; than: string }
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

function lookup(descriptor: Descriptor, tables: TermTable[]): { key: string; term: Term } | undefined {
  const keys = lookupKeys(descriptor)
  // The family's own terms win at any level of detail, so search all of them
  // before the built-in table: an override on "F.Z.S" must beat a built-in "m:F.Z.S".
  for (const table of tables) {
    for (const key of keys) {
      const term: Term | undefined = table[key]
      if (term) return { key, term }
    }
  }
}

/**
 * Points on the path where age decides the word but is unknown, in order:
 * the first sibling step without elder/younger, then a cousin's age relative
 * to the viewer. Each gives the elder and younger readings and whose age is
 * missing.
 */
function ageReadings(descriptor: Descriptor, viewer: string, path: Step[], sameGeneration: boolean) {
  const readings: { elder: Descriptor; younger: Descriptor; person: string; than: string }[] = []
  const i = descriptor.tokens.findIndex((t) => t === 'B' || t === 'Z')
  if (i >= 0) {
    const read = (age: 'e' | 'y') => ({ ...descriptor, tokens: descriptor.tokens.map((t, j) => (j === i ? age + t : t)) })
    readings.push({ elder: read('e'), younger: read('y'), person: path[i].to, than: i === 0 ? viewer : path[i - 1].to })
  }
  if (sameGeneration && !descriptor.egoAge) {
    readings.push({
      elder: { ...descriptor, egoAge: 'e' as const },
      younger: { ...descriptor, egoAge: 'y' as const },
      person: path[path.length - 1].to,
      than: viewer,
    })
  }
  return readings
}

function label(
  graph: FamilyGraph,
  viewer: string,
  path: Step[],
  language: Language,
  overrides: TermTable | undefined,
): KinshipLabel {
  const descriptor = describePath(graph, viewer, path)
  const tables = [overrides ?? {}, TERMS[language]]
  const found = lookup(descriptor, tables)
  if (found) return { key: found.key, native: found.term.native, latin: found.term.latin, fallback: false, path }

  // Better to offer "Periyappa / Chithappa" than an English description.
  // A cousin's word can hinge on the cousin's age even when the parent's is
  // unknown too, so try each unknown in turn.
  for (const readings of ageReadings(descriptor, viewer, path, isSameGeneration(descriptor, path))) {
    const elder = lookup(readings.elder, tables)
    const younger = lookup(readings.younger, tables)
    if (elder && younger) {
      const both = elder.term.native === younger.term.native
      return {
        key: lookupKeys(descriptor)[0],
        native: both ? elder.term.native : `${elder.term.native} / ${younger.term.native}`,
        latin: both
          ? elder.term.latin
          : elder.term.latin && younger.term.latin
            ? `${elder.term.latin} / ${younger.term.latin}`
            : undefined,
        fallback: false,
        ageUnknown: both ? undefined : { person: readings.person, than: readings.than },
        path,
      }
    }
  }

  return {
    key: lookupKeys(descriptor)[0],
    native: describeInEnglish(descriptor),
    fallback: true,
    path,
  }
}

/**
 * The word for one particular path from `viewer`, without searching for
 * paths. For family-wide checks (src/lib/family/gaps.ts) that already know
 * the shape they're asking about, e.g. "father's brother".
 */
export function labelForPath(
  graph: FamilyGraph,
  viewer: string,
  path: Step[],
  language: Language,
  overrides?: Partial<Record<Language, TermTable>>,
): KinshipLabel {
  return label(graph, viewer, path, language, overrides?.[language])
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
