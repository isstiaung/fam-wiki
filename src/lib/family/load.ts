import type { Payload } from 'payload'

import type { Language, TermTable } from './kinship/terms'
import type { FamilyData, FuzzyDate, Gender, ParentKind, PartnershipEnd } from './types'

type Ref = number | string | { id: number | string } | null | undefined

/** A relationship field's value as a string id, whatever depth it was fetched at. */
export const refId = (ref: Ref): string | undefined =>
  ref == null ? undefined : String(typeof ref === 'object' ? ref.id : ref)

interface FuzzyDateValue {
  value?: string | null
  precision?: FuzzyDate['precision'] | null
  circa?: boolean | null
}

export const toFuzzyDate = (d?: FuzzyDateValue | null): FuzzyDate | null =>
  d?.value ? { value: d.value, precision: d.precision ?? 'year', circa: d.circa } : null

const published = { _status: { equals: 'published' } } as const

export interface PersonSummary {
  id: string
  slug: string
  displayName: string
  photoUrl?: string
  nicknames: string[]
  birth: FuzzyDate | null
  death: FuzzyDate | null
  isLiving: boolean
}

/** Names and dates for everyone published, for lists and links. */
export async function loadPeopleIndex(payload: Payload): Promise<Map<string, PersonSummary>> {
  const { docs } = await payload.find({
    collection: 'people',
    where: published,
    pagination: false,
    depth: 1, // the photo's URL
    sort: 'displayName',
    select: {
      slug: true,
      displayName: true,
      photo: true,
      nicknames: true,
      birth: true,
      death: true,
      isLiving: true,
    },
  })
  return new Map(
    docs.map((p) => [
      String(p.id),
      {
        id: String(p.id),
        slug: p.slug ?? String(p.id),
        displayName: p.displayName ?? 'Unnamed',
        photoUrl: (typeof p.photo === 'object' && p.photo?.url) || undefined,
        nicknames: (p.nicknames ?? []).map((n) => n.name),
        birth: toFuzzyDate(p.birth),
        death: toFuzzyDate(p.death),
        isLiving: p.isLiving !== false,
      },
    ]),
  )
}

/**
 * The published family graph. Family scale is hundreds to low thousands of
 * people, so we load it whole and work in memory.
 */
export async function loadFamily(payload: Payload): Promise<FamilyData> {
  const [people, links, partnerships] = await Promise.all([
    payload.find({
      collection: 'people',
      where: published,
      pagination: false,
      depth: 0,
      select: { gender: true, birth: true, birthOrder: true },
    }),
    payload.find({ collection: 'parent-links', where: published, pagination: false, depth: 0 }),
    payload.find({ collection: 'partnerships', where: published, pagination: false, depth: 0 }),
  ])

  return {
    people: people.docs.map((p) => ({
      id: String(p.id),
      gender: (p.gender ?? 'unknown') as Gender,
      birth: toFuzzyDate(p.birth),
      birthOrder: p.birthOrder,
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
        ? [{ aId, bId, endReason: (p.endReason ?? null) as PartnershipEnd | null }]
        : []
    }),
  }
}

/** Family-specific kinship terms (the Kinship terms global), by language and key. */
export async function loadKinshipOverrides(
  payload: Payload,
): Promise<Partial<Record<Language, TermTable>>> {
  const global = await payload.findGlobal({ slug: 'kinship-terms', depth: 0 })
  const overrides: Partial<Record<Language, TermTable>> = {}
  for (const o of global.overrides ?? []) {
    const table = (overrides[o.language as Language] ??= {})
    table[o.key] = o.latin ? { native: o.native, latin: o.latin } : { native: o.native }
  }
  return overrides
}
