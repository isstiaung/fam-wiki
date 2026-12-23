import { randomUUID } from 'node:crypto'

import type { CollectionSlug, Payload, Where } from 'payload'

import { chunks, MAX_IN } from '@/lib/chunks'
import { refId, toFuzzyDate } from '@/lib/family/load'
import { TELL_PREFIX } from '@/lib/changeSets'
import { createAll, removeByOrigin } from '@/lib/import/apply'
import { comparable, same, storable } from '@/lib/import/values'
import { pendingChanges, pendingRecordIds } from '@/lib/moderation'
import type { LibTranslator } from '@/lib/translator'
import type { Person, TellSubmission, User } from '@/payload-types'
import { appendParagraphs, type FamilySnapshot, type TellPlan } from './review'

/** Change sets of applied submissions, and the origin of what they create (src/lib/changeSets.ts). */
export { TELL_PREFIX }

/** Ids of media the feature keeps: submissions' sources. For the orphan cleanup. */
export async function tellMediaIds(payload: Payload): Promise<number[]> {
  const { docs } = await payload.find({
    collection: 'tell-submissions',
    where: { source: { exists: true } },
    pagination: false,
    depth: 0,
    select: { source: true },
    overrideAccess: true,
  })
  return docs.map((d) => Number(refId(d.source))).filter(Boolean)
}

/** The published family with every field the review compares, and what's waiting for review. */
export async function loadSnapshot(payload: Payload): Promise<FamilySnapshot> {
  const published = { _status: { equals: 'published' } } as const
  const [people, links, partnerships, articles, pending] = await Promise.all([
    payload.find({ collection: 'people', where: published, pagination: false, depth: 0, sort: 'displayName', overrideAccess: true }),
    payload.find({ collection: 'parent-links', where: published, pagination: false, depth: 0, overrideAccess: true }),
    payload.find({ collection: 'partnerships', where: published, pagination: false, depth: 0, overrideAccess: true }),
    payload.find({
      collection: 'articles',
      pagination: false,
      depth: 0,
      select: { person: true, _status: true },
      overrideAccess: true,
    }),
    pendingChanges(payload),
  ])
  const pendingIds = (collection: string) =>
    new Set(pending.filter((c) => c.collection === collection).map((c) => c.id))
  const pendingPeople = pendingIds('people')
  const pendingArticles = pendingIds('articles')

  return {
    people: people.docs.map((p) => ({
      id: p.id,
      displayName: p.displayName ?? p.givenName,
      givenName: p.givenName,
      familyName: p.familyName,
      nicknames: (p.nicknames ?? []).map((n) => n.name),
      gender: p.gender,
      birth: toFuzzyDate(p.birth),
      death: toFuzzyDate(p.death),
      isLiving: p.isLiving !== false,
      birthOrder: p.birthOrder,
      nativePlace: p.nativePlace,
      currentLocation: p.currentLocation,
      occupation: p.occupation,
      education: p.education,
      nakshatram: p.nakshatram,
      rasi: p.rasi,
      pending: pendingPeople.has(String(p.id)),
    })),
    parentLinks: links.docs.flatMap((l) => {
      const [parentId, childId] = [Number(refId(l.parent)), Number(refId(l.child))]
      return parentId && childId ? [{ parentId, childId, kind: l.kind }] : []
    }),
    partnerships: partnerships.docs.flatMap((m) => {
      const [aId, bId] = [Number(refId(m.personA)), Number(refId(m.personB))]
      return aId && bId ? [{ aId, bId, endReason: m.endReason }] : []
    }),
    articles: articles.docs.flatMap((a) => {
      const personId = Number(refId(a.person))
      if (!personId) return []
      return [{ personId, pending: pendingArticles.has(String(a.id)) || a._status !== 'published' }]
    }),
  }
}

// ---------- Apply ----------

export interface AppliedChange {
  collection: 'people' | 'articles'
  id: number
  /** Only the fields this submission changed, as they were and as it left them. */
  before: Record<string, unknown>
  after: Record<string, unknown>
}

export interface Applied {
  changeSet: string
  counts: { people: number; parentLinks: number; partnerships: number; updated: number; entries: number; articles: number }
  updated: AppliedChange[]
}

type Doc = Record<string, unknown>

/** An apply failed and so did taking back what it had written: some of it is live. */
export class RevertFailed extends Error {}

/** Undo refused before changing anything (something added since refers to the submission's people). */
export class UndoRefused extends Error {}

/**
 * Everything an apply will do, worked out before it writes anything: its
 * change set, its counts, and for each existing person or article it will
 * change, the fields as they are and as it will leave them. Stored on the
 * submission when the apply starts, so if the request dies part-way the
 * page can still put back exactly what it wrote (see TELL `recover`).
 */
export async function prepareTelling(payload: Payload, plan: TellPlan, t: LibTranslator): Promise<Applied> {
  if (plan.errors.length) throw new Error(t('import.fixErrorsFirst'))
  const applied: Applied = {
    changeSet: `${TELL_PREFIX}${randomUUID()}`,
    counts: {
      people: plan.import.people.length,
      parentLinks: plan.import.parentLinks.length,
      partnerships: plan.import.partnerships.length,
      updated: plan.updates.length,
      entries: plan.entries.length,
      articles: plan.articles.length,
    },
    updated: [],
  }
  const read = { overrideAccess: true, depth: 0 } as const
  for (const u of plan.updates) {
    const doc = (await payload.findByID({ collection: 'people', id: u.personId, ...read })) as unknown as Doc
    const before: Doc = {}
    const after: Doc = {}
    for (const [field, value] of Object.entries(u.data)) {
      before[field] = comparable(field, doc[field])
      after[field] = comparable(field, value)
    }
    applied.updated.push({ collection: 'people', id: u.personId, before, after })
  }
  for (const a of plan.articles) {
    const person = plan.existing.get(a.person)
    if (person === undefined) continue
    const article = (await payload.find({ collection: 'articles', where: { person: { equals: person } }, limit: 1, ...read })).docs[0]
    if (article) {
      applied.updated.push({ collection: 'articles', id: article.id, before: { body: article.body ?? null }, after: { body: appendParagraphs(article.body, a.paragraphs) } })
    }
  }
  return applied
}

/**
 * Write a checked plan, published, as one change set: an admin approving
 * their own changes (spec §1), like the spreadsheet import. `prepared` is
 * prepareTelling's record (made here if not given). If any step fails,
 * everything done so far is undone before the error is reported; if that
 * undo fails too, RevertFailed says so.
 */
export async function applyTelling(
  payload: Payload,
  plan: TellPlan,
  user: User,
  t: LibTranslator,
  options: { source?: number | null; prepared?: Applied } = {},
): Promise<Applied> {
  const applied = options.prepared ?? (await prepareTelling(payload, plan, t))
  const { changeSet } = applied
  const common = { user, overrideAccess: true, depth: 0 } as const
  const change = (collection: AppliedChange['collection'], id: number) => applied.updated.find((c) => c.collection === collection && c.id === id)

  try {
    const ids = await createAll(payload, plan.import, user, changeSet, plan.existing)
    const id = (key: string) => ids.get(key)!

    for (const u of plan.updates) {
      await payload.update({ collection: 'people', id: u.personId, data: { ...u.data, _status: 'published' } as Partial<Person>, ...common })
    }

    for (const e of plan.entries) {
      await payload.create({
        collection: 'entries',
        data: {
          type: 'memory',
          title: e.title,
          body: e.body,
          subjects: e.subjects.map(id),
          sourcePerson: e.source ? id(e.source) : undefined,
          occurredOn: e.occurredOn ?? undefined,
          media: plan.attachSource && options.source ? [options.source] : [],
          changeSet,
          _status: 'published',
        },
        ...common,
      })
    }

    for (const a of plan.articles) {
      const person = id(a.person)
      const existing = await payload.find({
        collection: 'articles',
        where: { person: { equals: person } },
        limit: 1,
        ...common,
      })
      const article = existing.docs[0]
      if (article) {
        const planned = change('articles', article.id)
        const body = planned ? planned.after.body : appendParagraphs(article.body, a.paragraphs)
        await payload.update({ collection: 'articles', id: article.id, data: { body: body as never, _status: 'published' }, ...common })
        if (!planned) applied.updated.push({ collection: 'articles', id: article.id, before: { body: article.body ?? null }, after: { body } })
      } else {
        await payload.create({
          collection: 'articles',
          data: { person, body: appendParagraphs(null, a.paragraphs) as never, changeSet, _status: 'published' },
          ...common,
        })
      }
    }
    return applied
  } catch (error) {
    // Never leave half a submission live.
    try {
      await revertTelling(payload, applied, t)
    } catch (undoError) {
      payload.logger.error({ err: undoError, changeSet }, 'Could not undo a failed Tell the wiki apply')
      throw new RevertFailed(error instanceof Error ? error.message : String(error))
    }
    throw error
  }
}

// ---------- Undo ----------

/**
 * People this submission created that something outside it now refers to.
 * What it created is found by `origin`, which edits since don't change.
 */
async function outsideReferences(payload: Payload, changeSet: string): Promise<string[]> {
  const people = await payload.find({
    collection: 'people',
    where: { origin: { equals: changeSet } },
    pagination: false,
    depth: 0,
    select: { displayName: true },
    overrideAccess: true,
  })
  const names = new Map(people.docs.map((p) => [p.id, p.displayName ?? String(p.id)]))
  const referenced = new Set<number>()
  const check = async (
    collection: CollectionSlug,
    where: (ids: number[]) => Where,
    fields: string[],
    ours: (doc: Doc) => boolean = (doc) => doc.origin === changeSet,
  ) => {
    // Most checks list the chunk twice (parent or child…), so half of D1's budget.
    for (const ids of chunks([...names.keys()], MAX_IN / 2)) {
      const { docs } = await payload.find({ collection, where: where(ids), pagination: false, depth: 0, overrideAccess: true })
      for (const doc of docs as unknown as Doc[]) {
        if (ours(doc)) continue
        for (const field of fields) {
          for (const ref of [doc[field]].flat()) {
            const person = Number(refId(ref as number))
            if (names.has(person)) referenced.add(person)
          }
        }
      }
    }
  }
  await check('parent-links', (ids) => ({ or: [{ parent: { in: ids } }, { child: { in: ids } }] }), ['parent', 'child'])
  await check('partnerships', (ids) => ({ or: [{ personA: { in: ids } }, { personB: { in: ids } }] }), ['personA', 'personB'])
  await check('entries', (ids) => ({ or: [{ subjects: { in: ids } }, { sourcePerson: { in: ids } }] }), ['subjects', 'sourcePerson'])
  await check('articles', (ids) => ({ person: { in: ids } }), ['person'])
  await check('discussion-messages', (ids) => ({ person: { in: ids } }), ['person'], () => false)
  await check('users', (ids) => ({ or: [{ person: { in: ids } }, { requestedPerson: { in: ids } }] }), ['person', 'requestedPerson'], () => false)
  return [...referenced].map((id) => names.get(id)!)
}

/**
 * Refuse to put a submission back while a change to a record it updated is
 * waiting for review. Putting a field back saves the record as published,
 * and Payload starts every save from the latest version: a member's waiting
 * draft would go live with it, unreviewed. (What the submission created is
 * only deleted, never saved, and an apply's own rollback runs seconds after
 * the apply checked the same thing.)
 */
export async function refuseWhilePending(payload: Payload, applied: Pick<Applied, 'updated'>, t: LibTranslator) {
  const names: string[] = []
  for (const collection of ['people', 'articles'] as const) {
    const ids = (applied.updated ?? []).filter((change) => change.collection === collection).map((change) => change.id)
    const pending = await pendingRecordIds(payload, collection, ids)
    for (const id of pending) {
      const doc = (await payload.findByID({
        collection,
        id,
        depth: collection === 'articles' ? 1 : 0,
        draft: true,
        overrideAccess: true,
        disableErrors: true,
      })) as unknown as Doc | null
      const person = (collection === 'articles' ? doc?.person : doc) as { displayName?: string | null; givenName?: string | null } | null | undefined
      const name = person?.displayName || person?.givenName || `#${id}`
      names.push(collection === 'articles' ? t('tell.articleOf', { name }) : name)
    }
  }
  if (names.length) throw new UndoRefused(t('tell.undoPending', { names: [...new Set(names)].join(', '), count: names.length }))
}

/**
 * Put back what a submission changed and remove what it created. Safe to run
 * again, or over an apply that stopped part-way: a field is put back only
 * where it still holds what the submission set, and what it created is
 * found by origin. A change to a record that no longer exists (deleted, or
 * an article a merge folded into another) is skipped and reported in
 * `warnings`: there is nothing left to put back. Callers other than an
 * apply's own rollback check refuseWhilePending first.
 */
export async function revertTelling(payload: Payload, applied: Applied, t: LibTranslator): Promise<{ warnings: string[] }> {
  // Restore fields only where they still hold what this submission set, so a
  // later edit by someone else isn't thrown away.
  let gone = 0
  for (const change of [...applied.updated].reverse()) {
    const doc = (await payload.findByID({
      collection: change.collection,
      id: change.id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })) as unknown as Doc | null
    if (!doc) {
      gone++
      continue
    }
    const data: Doc = {}
    for (const [field, value] of Object.entries(change.after)) {
      if (same(comparable(field, doc[field]), value)) data[field] = storable(field, change.before[field])
    }
    if (Object.keys(data).length) {
      await payload.update({
        collection: change.collection,
        id: change.id,
        data: { ...data, _status: 'published' },
        depth: 0,
        overrideAccess: true,
      } as Parameters<Payload['update']>[0])
    }
  }

  // What it created, however it has been edited since.
  const where = { origin: { equals: applied.changeSet } }
  // An entry's files go with it unless another entry uses them; keep the
  // submission's source by detaching it first.
  const entries = await payload.find({ collection: 'entries', where, pagination: false, depth: 0, overrideAccess: true })
  for (const e of entries.docs) {
    if (e.media?.length) await payload.update({ collection: 'entries', id: e.id, data: { media: [] }, overrideAccess: true })
  }
  await payload.delete({ collection: 'entries', where, overrideAccess: true })
  await payload.delete({ collection: 'articles', where, overrideAccess: true })
  await removeByOrigin(payload, applied.changeSet, t)
  return { warnings: gone ? [t('tell.undoRecordGone', { count: gone })] : [] }
}

/**
 * Undo an applied submission. Checks first that nothing added since refers
 * to the people it created, and that no change to a record it updated is
 * waiting for review, so undo either goes through or changes nothing.
 * Returns warnings for what couldn't be put back (see revertTelling).
 */
export async function undoTelling(payload: Payload, submission: Pick<TellSubmission, 'applied' | 'status'>, t: LibTranslator) {
  const applied = submission.applied as unknown as Applied | null | undefined
  // `undoing`: claimed for this undo (TELL in ./status.ts), or finishing one that stopped part-way.
  if (!['applied', 'undoing'].includes(submission.status) || !applied) throw new UndoRefused(t('tell.notApplied'))
  if (!applied.changeSet?.startsWith(TELL_PREFIX)) throw new UndoRefused(t('tell.unknownChangeSet'))
  const blocked = await outsideReferences(payload, applied.changeSet)
  if (blocked.length) throw new UndoRefused(t('tell.outsideReferences', { names: blocked.join(', '), count: blocked.length }))
  // Deleting its memories would take the family's comments on them too.
  const entries = await payload.find({
    collection: 'entries',
    where: { origin: { equals: applied.changeSet } },
    pagination: false,
    depth: 0,
    select: { origin: true },
    overrideAccess: true,
  })
  let comments = 0
  for (const part of chunks(entries.docs.map((e) => e.id))) {
    comments += (await payload.count({ collection: 'comments', where: { entry: { in: part } }, overrideAccess: true })).totalDocs
  }
  if (comments) throw new UndoRefused(t('tell.hasComments', { count: comments }))
  await refuseWhilePending(payload, applied, t)
  return revertTelling(payload, applied, t)
}
