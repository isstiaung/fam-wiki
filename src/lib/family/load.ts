import type { Payload } from 'payload'

import type { PersonFacts } from './gaps'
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
        // The small copy when there is one: avatars are everywhere (the Everyone list shows them all).
        photoUrl: (typeof p.photo === 'object' && (p.photo?.sizes?.thumbnail?.url || p.photo?.url)) || undefined,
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

/**
 * What "What's missing" (gaps.ts) needs to know about everyone published,
 * in three queries whatever the family's size: people, articles with text,
 * and memories.
 */
export async function loadPersonFacts(payload: Payload): Promise<Map<string, PersonFacts>> {
  const [people, articles, memories] = await Promise.all([
    payload.find({
      collection: 'people',
      where: published,
      pagination: false,
      depth: 0,
      select: { givenName: true, isPlaceholder: true, isLiving: true, death: true, nativePlace: true, photo: true },
    }),
    payload.find({
      collection: 'articles',
      where: { and: [published, { searchText: { exists: true } }, { searchText: { not_equals: '' } }] },
      pagination: false,
      depth: 0,
      select: { person: true },
    }),
    payload.find({
      collection: 'entries',
      where: { and: [published, { type: { equals: 'memory' } }] },
      pagination: false,
      depth: 0,
      select: { subjects: true },
    }),
  ])

  const withArticle = new Set(articles.docs.map((a) => refId(a.person)))
  const memoryCount = new Map<string, number>()
  for (const entry of memories.docs) {
    for (const subject of entry.subjects ?? []) {
      const id = refId(subject)
      if (id) memoryCount.set(id, (memoryCount.get(id) ?? 0) + 1)
    }
  }

  return new Map(
    people.docs.map((p) => {
      const id = String(p.id)
      return [
        id,
        {
          id,
          name: p.givenName ?? '',
          isPlaceholder: Boolean(p.isPlaceholder),
          isLiving: p.isLiving !== false,
          death: toFuzzyDate(p.death),
          hasNativePlace: Boolean(p.nativePlace?.trim()),
          hasPhoto: p.photo != null,
          hasArticle: withArticle.has(id),
          memories: memoryCount.get(id) ?? 0,
        },
      ]
    }),
  )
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
