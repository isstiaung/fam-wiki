import { randomUUID } from 'node:crypto'

import type { Payload } from 'payload'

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
    return await createAll(payload, plan, user, changeSet)
  } catch (error) {
    // Never leave half a family live: remove whatever this import created.
    await undoImport(payload, changeSet, t).catch((undoError) =>
      payload.logger.error({ err: undoError, changeSet }, 'Could not undo a failed import'),
    )
    throw error
  }
}

async function createAll(payload: Payload, plan: ImportPlan, user: User, changeSet: string) {
  const common = { user, overrideAccess: true, depth: 0, context: { [TRUSTED_IMPORT]: true } } as const
  const ids = new Map<string, number>()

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

  return { changeSet, people: plan.people.length, links: plan.parentLinks.length, partnerships: plan.partnerships.length }
}

/** Remove everything an import created: links first, then the people. */
export async function undoImport(payload: Payload, changeSet: string, t: LibTranslator) {
  if (!changeSet.startsWith(IMPORT_PREFIX)) throw new Error(t('import.notAnImport'))
  const where = { changeSet: { equals: changeSet } }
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
