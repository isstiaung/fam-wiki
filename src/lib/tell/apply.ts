import { randomUUID } from 'node:crypto'

import type { CollectionSlug, Payload, Where } from 'payload'

import { chunks as sharedChunks } from '@/lib/chunks'
import { refId, toFuzzyDate } from '@/lib/family/load'
import { createAll, removeChangeSet } from '@/lib/import/apply'
import { pendingChanges } from '@/lib/moderation'
import type { LibTranslator } from '@/lib/translator'
import type { Person, TellSubmission, User } from '@/payload-types'
import { appendParagraphs, type FamilySnapshot, type TellPlan } from './review'

/** Change sets of applied submissions; never `import-`, so the spreadsheet undo leaves them alone. */
export const TELL_PREFIX = 'tell-'

/** D1 binds at most 100 parameters per query; keep `in` lists under that. */
const CHUNK = 90
const chunks = <T>(items: T[]) =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK))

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

/** A field's value in a form that compares reliably (no array ids, no missing-vs-null). */
function comparable(field: string, value: unknown): unknown {
  if (field === 'nicknames') return ((value as { name: string }[] | null) ?? []).map((n) => n.name)
  if (field === 'birth' || field === 'death') {
    const d = value as { value?: string | null; precision?: string | null; circa?: boolean | null } | null
    return d?.value ? { value: d.value, precision: d.precision ?? 'year', circa: Boolean(d.circa) } : null
  }
  return value ?? null
}

/** Back into what Payload takes. */
function storable(field: string, value: unknown): unknown {
  if (field === 'nicknames') return (value as string[]).map((name) => ({ name }))
  if ((field === 'birth' || field === 'death') && value === null) return { value: null, precision: null, circa: false }
  return value
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Write a checked plan, published, as one change set: an admin approving
 * their own changes (spec §1), like the spreadsheet import. If any step
 * fails, everything done so far is undone before the error is reported.
 */
export async function applyTelling(
  payload: Payload,
  plan: TellPlan,
  user: User,
  t: LibTranslator,
  options: { source?: number | null } = {},
): Promise<Applied> {
  if (plan.errors.length) throw new Error(t('import.fixErrorsFirst'))
  const changeSet = `${TELL_PREFIX}${randomUUID()}`
  const applied: Applied = {
    changeSet,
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
  const common = { user, overrideAccess: true, depth: 0 } as const

  try {
    const ids = await createAll(payload, plan.import, user, changeSet, plan.existing)
    const id = (key: string) => ids.get(key)!

    for (const u of plan.updates) {
      const doc = (await payload.findByID({ collection: 'people', id: u.personId, ...common })) as unknown as Doc
      const before: Doc = {}
      const after: Doc = {}
      for (const [field, value] of Object.entries(u.data)) {
        before[field] = comparable(field, doc[field])
        after[field] = comparable(field, value)
      }
      await payload.update({ collection: 'people', id: u.personId, data: { ...u.data, _status: 'published' } as Partial<Person>, ...common })
      applied.updated.push({ collection: 'people', id: u.personId, before, after })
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
        const body = appendParagraphs(article.body, a.paragraphs)
        await payload.update({ collection: 'articles', id: article.id, data: { body: body as never, _status: 'published' }, ...common })
        applied.updated.push({ collection: 'articles', id: article.id, before: { body: article.body ?? null }, after: { body } })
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
    await revert(payload, applied, t).catch((undoError) =>
      payload.logger.error({ err: undoError, changeSet }, 'Could not undo a failed Tell the wiki apply'),
    )
    throw error
  }
}

// ---------- Undo ----------

/** People this change set created that something outside it now refers to. */
async function outsideReferences(payload: Payload, changeSet: string): Promise<string[]> {
  const people = await payload.find({
    collection: 'people',
    where: { changeSet: { equals: changeSet } },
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
    ours: (doc: Doc) => boolean = (doc) => doc.changeSet === changeSet,
  ) => {
    for (const ids of chunks([...names.keys()])) {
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

/** Put back what a submission changed and remove what it created. */
async function revert(payload: Payload, applied: Applied, t: LibTranslator) {
  // Restore fields only where they still hold what this submission set, so a
  // later edit by someone else isn't thrown away.
  for (const change of [...applied.updated].reverse()) {
    const doc = (await payload.findByID({ collection: change.collection, id: change.id, depth: 0, overrideAccess: true })) as unknown as Doc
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

  const where = { changeSet: { equals: applied.changeSet } }
  // An entry's files go with it unless another entry uses them; keep the
  // submission's source by detaching it first.
  const entries = await payload.find({ collection: 'entries', where, pagination: false, depth: 0, overrideAccess: true })
  for (const e of entries.docs) {
    if (e.media?.length) await payload.update({ collection: 'entries', id: e.id, data: { media: [] }, overrideAccess: true })
  }
  await payload.delete({ collection: 'entries', where, overrideAccess: true })
  await payload.delete({ collection: 'articles', where, overrideAccess: true })
  await removeChangeSet(payload, applied.changeSet, t)
}

/**
 * Undo an applied submission. Checks first that nothing added since refers
 * to the people it created, so undo either goes through or changes nothing.
 */
export async function undoTelling(payload: Payload, submission: Pick<TellSubmission, 'applied' | 'status'>, t: LibTranslator) {
  const applied = submission.applied as unknown as Applied | null | undefined
  if (submission.status !== 'applied' || !applied) throw new Error(t('tell.notApplied'))
  if (!applied.changeSet?.startsWith(TELL_PREFIX)) throw new Error(t('tell.unknownChangeSet'))
  const blocked = await outsideReferences(payload, applied.changeSet)
  if (blocked.length) throw new Error(t('tell.outsideReferences', { names: blocked.join(', '), count: blocked.length }))
  // Deleting its memories would take the family's comments on them too.
  const entries = await payload.find({
    collection: 'entries',
    where: { changeSet: { equals: applied.changeSet } },
    pagination: false,
    depth: 0,
    select: { changeSet: true },
    overrideAccess: true,
  })
  let comments = 0
  for (const part of sharedChunks(entries.docs.map((e) => e.id))) {
    comments += (await payload.count({ collection: 'comments', where: { entry: { in: part } }, overrideAccess: true })).totalDocs
  }
  if (comments) throw new Error(t('tell.hasComments', { count: comments }))
  await revert(payload, applied, t)
}
