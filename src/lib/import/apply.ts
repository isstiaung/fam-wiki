import { randomUUID } from 'node:crypto'

import type { Payload, Where } from 'payload'

import { chunks, MAX_IN } from '@/lib/chunks'
import type { LibTranslator } from '@/lib/translator'
import type { User } from '@/payload-types'
import type { ImportPlan } from './plan'

/** Tells validators the import was already checked as a whole (see ParentLinks). */
export const TRUSTED_IMPORT = 'trustedImport'

export const IMPORT_PREFIX = 'import-'

/**
 * Create everything in a checked plan, published, tagged with one change set.
 * Only admins import, and admins may approve their own changes (spec §1), so
 * this skips the review queue. D1 has no interactive transactions, so if any
 * step fails the whole import is undone before the error is reported.
 */
export async function applyImport(payload: Payload, plan: ImportPlan, user: User, t: LibTranslator) {
  if (plan.errors.length) throw new Error(t('import.fixErrorsFirst'))
  const changeSet = `${IMPORT_PREFIX}${randomUUID()}`
  try {
    await createAll(payload, plan, user, changeSet)
    return { changeSet, people: plan.people.length, links: plan.parentLinks.length, partnerships: plan.partnerships.length }
  } catch (error) {
    // Never leave half a family live: remove whatever this import created.
    await undoImport(payload, changeSet, t).catch((undoError) =>
      payload.logger.error({ err: undoError, changeSet }, 'Could not undo a failed import'),
    )
    throw error
  }
}

/**
 * Create a checked plan's people, parent links and partnerships, published
 * and tagged with `changeSet`. `existing` maps keys of people already in the
 * tree to their ids, so "Tell the wiki" can link new people to them.
 * Returns the id for every key.
 */
export async function createAll(
  payload: Payload,
  plan: ImportPlan,
  user: User,
  changeSet: string,
  existing: Map<string, number> = new Map(),
) {
  const common = { user, overrideAccess: true, depth: 0, context: { [TRUSTED_IMPORT]: true } } as const
  const ids = new Map<string, number>(existing)

  for (const p of plan.people) {
    const doc = await payload.create({
      ...common,
      collection: 'people',
      data: {
        givenName: p.givenName,
        familyName: p.familyName,
        displayName: p.displayName,
        nicknames: p.nicknames.map((name) => ({ name })),
        gender: p.gender,
        birth: p.birth ?? undefined,
        death: p.death ?? undefined,
        birthOrder: p.birthOrder,
        isLiving: p.isLiving,
        nativePlace: p.nativePlace,
        currentLocation: p.currentLocation,
        phone: p.phone,
        email: p.email,
        occupation: p.occupation,
        education: p.education,
        isPlaceholder: p.isPlaceholder,
        nakshatram: p.nakshatram as never,
        rasi: p.rasi as never,
        changeSet,
        _status: 'published',
      },
    })
    ids.set(p.key, doc.id)
  }

  for (const l of plan.parentLinks) {
    await payload.create({
      ...common,
      collection: 'parent-links',
      data: { parent: ids.get(l.parentKey)!, child: ids.get(l.childKey)!, kind: l.kind, changeSet, _status: 'published' },
    })
  }

  for (const p of plan.partnerships) {
    await payload.create({
      ...common,
      collection: 'partnerships',
      data: {
        personA: ids.get(p.aKey)!,
        personB: ids.get(p.bKey)!,
        order: p.order,
        start: p.start ?? undefined,
        end: p.end ?? undefined,
        endReason: p.endReason,
        changeSet,
        _status: 'published',
      },
    })
  }

  // Every key's id, including the people just created.
  return ids
}

/** Remove everything an import created: links first, then the people. */
/**
 * Things added since the import that refer to its people. Undo deletes the
 * people, so it must refuse while any of these exist rather than strand them.
 */
async function laterReferences(payload: Payload, changeSet: string, ids: number[]) {
  const notThisImport = { or: [{ changeSet: { not_equals: changeSet } }, { changeSet: { exists: false } }] }
  const found = new Map<'parentLinks' | 'partnerships' | 'entries' | 'articles' | 'discussion' | 'accounts', number>()
  // Each query lists the chunk twice (parent or child…), so half of D1's budget.
  for (const part of chunks(ids, MAX_IN / 2)) {
    const checks = [
      ['parentLinks' as const, 'parent-links', { and: [notThisImport, { or: [{ parent: { in: part } }, { child: { in: part } }] }] }],
      ['partnerships', 'partnerships', { and: [notThisImport, { or: [{ personA: { in: part } }, { personB: { in: part } }] }] }],
      ['entries', 'entries', { or: [{ subjects: { in: part } }, { sourcePerson: { in: part } }] }],
      ['articles', 'articles', { person: { in: part } }],
      ['discussion', 'discussion-messages', { person: { in: part } }],
      ['accounts', 'users', { or: [{ person: { in: part } }, { requestedPerson: { in: part } }] }],
    ] as const
    for (const [what, collection, where] of checks) {
      const { totalDocs } = await payload.count({ collection, where: where as Where, overrideAccess: true })
      if (totalDocs) found.set(what, (found.get(what) ?? 0) + totalDocs)
    }
  }
  return found
}

export async function undoImport(payload: Payload, changeSet: string, t: LibTranslator) {
  if (!changeSet.startsWith(IMPORT_PREFIX)) throw new Error(t('import.notAnImport'))
  return removeChangeSet(payload, changeSet, t)
}

/** The people, parent links and partnerships tagged with a change set, removed. */
export async function removeChangeSet(payload: Payload, changeSet: string, t: LibTranslator) {
  const where = { changeSet: { equals: changeSet } }
  const people = await payload.find({
    collection: 'people',
    where,
    pagination: false,
    depth: 0,
    select: { changeSet: true },
    overrideAccess: true,
  })
  // Check everything first, so a refused undo changes nothing.
  const later = await laterReferences(payload, changeSet, people.docs.map((p) => p.id))
  if (later.size) {
    const what = [...later].map(([kind, count]) => t(`import.laterKinds.${kind}`, { count })).join(', ')
    throw new Error(t('import.stillUsed', { what }))
  }
  await payload.delete({ collection: 'parent-links', where, overrideAccess: true })
  await payload.delete({ collection: 'partnerships', where, overrideAccess: true })
  const result = await payload.delete({ collection: 'people', where, overrideAccess: true })
  if (result.errors.length) {
    throw new Error(t('import.couldNotRemove', { errors: result.errors.map((e) => e.message).join('; ') }))
  }
  return result.docs.length
}

/** Recent imports, newest first, for the admin screen. */
export async function recentImports(payload: Payload) {
  const people = await payload.find({
    collection: 'people',
    where: { changeSet: { like: IMPORT_PREFIX } },
    pagination: false,
    depth: 0,
    sort: '-createdAt',
    select: { changeSet: true, createdAt: true },
    overrideAccess: true,
  })
  const imports = new Map<string, { changeSet: string; createdAt: string; people: number }>()
  for (const p of people.docs) {
    const key = p.changeSet!
    const entry = imports.get(key) ?? { changeSet: key, createdAt: p.createdAt, people: 0 }
    entry.people++
    imports.set(key, entry)
  }
  return [...imports.values()]
}
