import type { Payload } from 'payload'

import { refId, toFuzzyDate } from '@/lib/family/load'
import { PERSON_SELECT, pendingPeople } from './apply'
import type { WikiState } from './diff'
import { wikiValues, type Values } from './values'

const published = { _status: { equals: 'published' } } as const

/**
 * The wiki's side of a re-import: this sheet's people with what the sheet
 * said last time, and the published links and partnerships. A handful of
 * queries whatever the sheet's size (the pending check is one per 20 people).
 */
export async function loadWikiState(payload: Payload, source: string): Promise<WikiState> {
  const [ours, everyone, links, partnerships] = await Promise.all([
    payload.find({
      collection: 'people',
      where: { importSource: { equals: source } },
      pagination: false,
      depth: 0,
      select: PERSON_SELECT,
      overrideAccess: true,
    }),
    payload.find({ collection: 'people', where: published, pagination: false, depth: 0, select: { gender: true }, overrideAccess: true }),
    payload.find({ collection: 'parent-links', where: published, pagination: false, depth: 0, overrideAccess: true }),
    payload.find({ collection: 'partnerships', where: published, pagination: false, depth: 0, overrideAccess: true }),
  ])
  const pending = await pendingPeople(payload, ours.docs.map((p) => p.id))

  return {
    people: ours.docs.map((p) => ({
      id: p.id,
      name: p.displayName ?? p.givenName,
      slug: p.slug,
      importSource: p.importSource,
      importKey: p.importKey,
      importedValues: (p.importedValues as Values | null) ?? null,
      values: wikiValues(p as unknown as Record<string, unknown>),
      blocked: pending.has(p.id) ? 'pending' : p._status !== 'published' ? 'unpublished' : undefined,
    })),
    allIds: everyone.docs.map((p) => p.id),
    parentLinks: links.docs.flatMap((l) => {
      const [parentId, childId] = [Number(refId(l.parent)), Number(refId(l.child))]
      return parentId && childId ? [{ parentId, childId, kind: l.kind }] : []
    }),
    partnerships: partnerships.docs.flatMap((m) => {
      const [aId, bId] = [Number(refId(m.personA)), Number(refId(m.personB))]
      return aId && bId
        ? [{ aId, bId, order: m.order, start: toFuzzyDate(m.start), end: toFuzzyDate(m.end), endReason: m.endReason }]
        : []
    }),
  }
}
