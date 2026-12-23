import type { Payload } from 'payload'

import { compareFuzzyDates } from '@/lib/family/fuzzyDate'
import { refId, toFuzzyDate } from '@/lib/family/load'
import type { FuzzyDate, Gender, ParentKind, PartnershipEnd, ViewerRole } from '@/lib/family/types'
import { visibleFamily } from '@/lib/family/visibility'
import { toGedcomDate } from './dates'
import { GedcomWriter, NO_PARTNERSHIP, OUR_SOURCE } from './lines'

// The published tree as GEDCOM 5.5.1, the format every genealogy app reads.
// GEDCOM groups people into families (a couple and their children) where the
// wiki stores parent links and partnerships, so families are built here:
// one per partnership, plus one per pair (or single parent) of parents
// without a partnership. Fields GEDCOM has no tag for use underscore tags,
// which other apps ignore: _NAKSHATRAM, _RASI, _BIRTHORDER, _PLACEHOLDER;
// non-birth parents use the widely read _FREL/_MREL (father's/mother's
// relationship) next to the standard PEDI. A family of two parents who
// aren't partners is marked _NOPARTNERSHIP, so importing the file again
// doesn't invent a partnership (other apps ignore it; see import.ts).

export interface GedcomPerson {
  id: string
  givenName: string
  familyName?: string | null
  nicknames: string[]
  gender: Gender
  birth?: FuzzyDate | null
  death?: FuzzyDate | null
  isLiving: boolean
  isPlaceholder?: boolean | null
  birthOrder?: number | null
  nativePlace?: string | null
  currentLocation?: string | null
  occupation?: string | null
  education?: string | null
  nakshatram?: string | null
  rasi?: string | null
}

export interface GedcomTree {
  people: GedcomPerson[]
  parentLinks: { parentId: string; childId: string; kind: ParentKind }[]
  partnerships: {
    aId: string
    bId: string
    order?: number | null
    start?: FuzzyDate | null
    end?: FuzzyDate | null
    endReason?: PartnershipEnd | null
  }[]
}

export interface GedcomOptions {
  /** Say which parents are adoptive, step or guardians (admins only: members see the neutral view). */
  labelKinds: boolean
  /** Include living people's dates, places and other details. Names and family links are always included. */
  livingDetails: boolean
  now?: Date
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const gedcomDay = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`

const REL: Partial<Record<ParentKind, string>> = { adoptive: 'Adopted', step: 'Step', guardian: 'Guardian' }
const PEDI: Partial<Record<ParentKind, string>> = { adoptive: 'adopted', guardian: 'foster' }

interface Family {
  key: string
  husb?: string
  wife?: string
  partnership?: GedcomTree['partnerships'][number]
  children: { id: string; kinds: Map<string, ParentKind> }[]
}

/** Families from parent links and partnerships; see the note at the top. */
export function buildFamilies(tree: GedcomTree): Family[] {
  const gender = new Map(tree.people.map((p) => [p.id, p.gender]))
  const families = new Map<string, Family>()
  const pairKey = (a: string, b?: string) => (b === undefined ? `${a}|` : [a, b].sort().join('|'))
  const family = (a: string, b?: string, key = pairKey(a, b)) => {
    let f = families.get(key)
    if (!f) {
      // Husband and wife by gender; otherwise in the order given.
      const [x, y] = b !== undefined && (gender.get(a) === 'female' || gender.get(b) === 'male') ? [b, a] : [a, b]
      f = y === undefined && gender.get(x) === 'female' ? { key, wife: x, children: [] } : { key, husb: x, wife: y, children: [] }
      families.set(key, f)
    }
    return f
  }

  // A couple's children go in its first family; a second partnership between
  // the same two people (rare: the wiki keeps one per couple) gets its own.
  for (const p of tree.partnerships) {
    let f = family(p.aId, p.bId)
    for (let n = 2; f.partnership; n++) f = family(p.aId, p.bId, `${pairKey(p.aId, p.bId)}#${n}`)
    f.partnership = p
  }

  const parentsOf = new Map<string, { parentId: string; kind: ParentKind }[]>()
  for (const l of tree.parentLinks) parentsOf.set(l.childId, [...(parentsOf.get(l.childId) ?? []), l])
  const partnered = new Set(tree.partnerships.map((p) => pairKey(p.aId, p.bId)))

  for (const [childId, parents] of parentsOf) {
    const left = [...parents]
    const place = (members: typeof parents) => {
      const f = family(members[0].parentId, members[1]?.parentId)
      f.children.push({ id: childId, kinds: new Map(members.map((m) => [m.parentId, m.kind])) })
      for (const m of members) left.splice(left.indexOf(m), 1)
    }
    // Parents who are partners share a family…
    for (let i = 0; i < left.length; i++) {
      for (let j = i + 1; j < left.length; j++) {
        if (partnered.has(pairKey(left[i].parentId, left[j].parentId))) {
          place([left[i], left[j]])
          i = -1
          break
        }
      }
    }
    // …then the rest pair up within a kind (two birth parents, two adoptive), or stand alone.
    const byKind = new Map<ParentKind, typeof parents>()
    for (const l of [...left].sort((a, b) => a.kind.localeCompare(b.kind))) byKind.set(l.kind, [...(byKind.get(l.kind) ?? []), l])
    for (const group of byKind.values()) while (group.length) place(group.splice(0, 2))
  }
  return [...families.values()]
}

/** The tree as a GEDCOM 5.5.1 file (UTF-8). */
export function buildGedcom(tree: GedcomTree, { labelKinds, livingDetails, now = new Date() }: GedcomOptions): string {
  const people = [...tree.people].sort((a, b) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id))
  const byId = new Map(people.map((p) => [p.id, p]))
  // Only links between people in the file (a published link may point at someone still in draft).
  const families = buildFamilies({
    people,
    parentLinks: tree.parentLinks.filter((l) => byId.has(l.parentId) && byId.has(l.childId)),
    partnerships: tree.partnerships.filter((p) => byId.has(p.aId) && byId.has(p.bId)),
  })
  // By the person's own id, not their place in this file: a re-import finds people by these
  // (src/lib/gedcom/import.ts), and a place changes whenever someone before them is added,
  // deleted or left out of the export.
  const indi = new Map(people.map((p) => [p.id, `@I${p.id}@`]))
  const fam = new Map(families.map((f, i) => [f.key, `@F${i + 1}@`]))

  // Children in birth order, the GEDCOM convention.
  const born = (id: string) => byId.get(id)
  for (const f of families) {
    f.children.sort((x, y) => {
      const a = born(x.id)
      const b = born(y.id)
      return (
        (a?.birthOrder ?? Infinity) - (b?.birthOrder ?? Infinity) ||
        (compareFuzzyDates(a?.birth, b?.birth) ?? 0) ||
        Number(x.id) - Number(y.id)
      )
    })
  }

  const g = new GedcomWriter()
  g.line(0, 'HEAD')
  g.line(1, 'SOUR', OUR_SOURCE).line(2, 'NAME', 'Family Wiki')
  g.line(1, 'DATE', gedcomDay(now))
  g.pointer(1, 'SUBM', '@SUBM@')
  g.line(1, 'GEDC').line(2, 'VERS', '5.5.1').line(2, 'FORM', 'LINEAGE-LINKED')
  g.line(1, 'CHAR', 'UTF-8')
  g.line(0, 'SUBM', undefined, '@SUBM@').line(1, 'NAME', 'Family Wiki')

  for (const p of people) {
    const details = !p.isLiving || livingDetails
    g.line(0, 'INDI', undefined, indi.get(p.id))
    const given = p.givenName.replace(/\//g, '')
    const surname = (p.familyName ?? '').replace(/\//g, '')
    g.line(1, 'NAME', `${given} /${surname}/`.trim())
    if (given) g.line(2, 'GIVN', given)
    if (surname) g.line(2, 'SURN', surname)
    if (p.nicknames.length) g.line(2, 'NICK', p.nicknames.join(', '))
    g.line(1, 'SEX', p.gender === 'male' ? 'M' : p.gender === 'female' ? 'F' : 'U')
    if (details && p.birth?.value) g.line(1, 'BIRT').line(2, 'DATE', toGedcomDate(p.birth))
    if (!p.isLiving) {
      if (p.death?.value) g.line(1, 'DEAT').line(2, 'DATE', toGedcomDate(p.death))
      else g.line(1, 'DEAT', 'Y')
    }
    if (details) {
      if (p.nativePlace) g.line(1, 'EVEN').line(2, 'TYPE', 'Native place').line(2, 'PLAC', p.nativePlace)
      if (p.currentLocation) g.line(1, 'RESI').line(2, 'PLAC', p.currentLocation)
      if (p.occupation) g.line(1, 'OCCU', p.occupation)
      if (p.education) g.line(1, 'EDUC', p.education)
      if (p.nakshatram) g.line(1, '_NAKSHATRAM', p.nakshatram)
      if (p.rasi) g.line(1, '_RASI', p.rasi)
    }
    if (p.birthOrder) g.line(1, '_BIRTHORDER', p.birthOrder)
    if (p.isPlaceholder) g.line(1, '_PLACEHOLDER', 'Y')

    const spouseIn = families
      .filter((f) => f.husb === p.id || f.wife === p.id)
      .sort((a, b) => (a.partnership?.order ?? Infinity) - (b.partnership?.order ?? Infinity) || (compareFuzzyDates(a.partnership?.start, b.partnership?.start) ?? 0))
    for (const f of spouseIn) g.pointer(1, 'FAMS', fam.get(f.key))
    for (const f of families) {
      const entry = f.children.find((c) => c.id === p.id)
      if (!entry) continue
      g.pointer(1, 'FAMC', fam.get(f.key))
      const kinds = new Set(entry.kinds.values())
      const only = kinds.size === 1 ? [...kinds][0] : undefined
      if (labelKinds && only && PEDI[only]) g.line(2, 'PEDI', PEDI[only])
    }
  }

  for (const f of families) {
    g.line(0, 'FAM', undefined, fam.get(f.key))
    if (f.husb) g.pointer(1, 'HUSB', indi.get(f.husb))
    if (f.wife) g.pointer(1, 'WIFE', indi.get(f.wife))
    for (const c of f.children) {
      g.pointer(1, 'CHIL', indi.get(c.id))
      if (!labelKinds) continue
      const father = f.husb ? REL[c.kinds.get(f.husb) ?? 'biological'] : undefined
      const mother = f.wife ? REL[c.kinds.get(f.wife) ?? 'biological'] : undefined
      if (father) g.line(2, '_FREL', father)
      if (mother) g.line(2, '_MREL', mother)
    }
    const p = f.partnership
    if (!p) {
      if (f.husb && f.wife) g.line(1, NO_PARTNERSHIP, 'Y')
      continue
    }
    // Marriage dates are about both partners; leave them out while either is living, unless asked.
    const details = livingDetails || ![p.aId, p.bId].some((id) => byId.get(id)?.isLiving)
    const start = details ? toGedcomDate(p.start) : undefined
    const end = details ? toGedcomDate(p.end) : undefined
    if (start) g.line(1, 'MARR').line(2, 'DATE', start)
    else g.line(1, 'MARR', 'Y')
    if (p.endReason === 'divorce') {
      if (end) g.line(1, 'DIV').line(2, 'DATE', end)
      else g.line(1, 'DIV', 'Y')
    } else if (p.endReason === 'separation') {
      g.line(1, 'EVEN').line(2, 'TYPE', 'Separation')
      if (end) g.line(2, 'DATE', end)
    }
  }

  g.line(0, 'TRLR')
  return g.toString()
}

const published = { _status: { equals: 'published' } } as const

/**
 * The published tree as the viewer may see it: members get the neutral view
 * (no hidden relationships, no adoptive/step labels), admins everything.
 */
export async function loadGedcomTree(payload: Payload, role: ViewerRole): Promise<GedcomTree> {
  const [people, links, partnerships] = await Promise.all([
    payload.find({ collection: 'people', where: published, pagination: false, depth: 0, overrideAccess: true }),
    payload.find({ collection: 'parent-links', where: published, pagination: false, depth: 0, overrideAccess: true }),
    payload.find({ collection: 'partnerships', where: published, pagination: false, depth: 0, overrideAccess: true }),
  ])
  const full: GedcomTree = {
    people: people.docs.map((p) => ({
      id: String(p.id),
      givenName: p.givenName,
      familyName: p.familyName,
      nicknames: (p.nicknames ?? []).map((n) => n.name),
      gender: (p.gender ?? 'unknown') as Gender,
      birth: toFuzzyDate(p.birth),
      death: toFuzzyDate(p.death),
      isLiving: p.isLiving !== false,
      isPlaceholder: p.isPlaceholder,
      birthOrder: p.birthOrder,
      nativePlace: p.nativePlace,
      currentLocation: p.currentLocation,
      occupation: p.occupation,
      education: p.education,
      nakshatram: p.nakshatram,
      rasi: p.rasi,
    })),
    parentLinks: links.docs.flatMap((l) => {
      const parentId = refId(l.parent)
      const childId = refId(l.child)
      return parentId && childId ? [{ parentId, childId, kind: l.kind as ParentKind }] : []
    }),
    partnerships: partnerships.docs.flatMap((p) => {
      const aId = refId(p.personA)
      const bId = refId(p.personB)
      return aId && bId
        ? [{ aId, bId, order: p.order, start: toFuzzyDate(p.start), end: toFuzzyDate(p.end), endReason: p.endReason ?? null }]
        : []
    }),
  }
  if (role === 'admin') return full

  const visible = visibleFamily(
    { people: full.people.map((p) => ({ id: p.id, gender: p.gender })), parentLinks: full.parentLinks, partnerships: full.partnerships },
    role,
  )
  const linkKey = (l: { parentId: string; childId: string }) => `${l.parentId}>${l.childId}`
  const keptLinks = new Set(visible.parentLinks.map(linkKey))
  const keptPairs = new Set(visible.partnerships.map((p) => `${p.aId}|${p.bId}`))
  return {
    people: full.people,
    // Neutral view: adoptive and step parents are simply parents.
    parentLinks: full.parentLinks.filter((l) => keptLinks.has(linkKey(l))).map((l) => ({ ...l, kind: 'biological' as const })),
    partnerships: full.partnerships.filter((p) => keptPairs.has(`${p.aId}|${p.bId}`)),
  }
}
