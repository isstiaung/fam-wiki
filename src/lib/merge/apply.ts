import { createHash, randomUUID } from 'node:crypto'

import type { CollectionSlug, Payload, Where } from 'payload'

import { chunks, MAX_IN } from '@/lib/chunks'
import { refId } from '@/lib/family/load'
import type { Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'
import { TRUSTED_IMPORT } from '@/lib/import/apply'
import { isModerated, LATEST_DRAFT, markLatestVersion, MERGED, MODERATED, type ModeratedSlug } from '@/lib/moderation'
import { claimKv, defineMachine, isStale, nextState } from '@/lib/stateMachine'
import type { LibTranslator } from '@/lib/translator'
import type { Person, User } from '@/payload-types'
import {
  appendArticle,
  type ArticleChoice,
  type MergeContext,
  type MergePlan,
  repointApplied,
  repointProposal,
} from './plan'

/**
 * Writing a merge (plan.ts decides what), and putting it back. D1 has no
 * transactions a Worker can hold open, so every write is recorded as a step
 * with what it replaced; if one fails, the steps done so far are reverted in
 * reverse order. The same steps are kept in a merge record (Payload's
 * key-value store, `merge:<id>`) that explains the merge later and lets an
 * admin undo it.
 */

type Doc = Record<string, unknown>

/** One write, with what's needed to put it back. */
export type MergeStep =
  | { op: 'update'; collection: CollectionSlug; id: number; before: Doc; after: Doc }
  | { op: 'delete'; collection: CollectionSlug; id: number; doc: Doc }

/**
 * A merge record's life (its `status`):
 *
 *   running ──finish──▶ done ──undo──▶ undoing ──undone──▶ undone
 *      │                                 ▲  │
 *      └── stuck (died part-way) ──undo──┘  └─ stuck (died part-way) ──undo (finish it)
 *
 * The record is written, with every step the merge will take, before it
 * changes anything, so a merge whose request dies part-way can still be
 * undone (a step that never ran is skipped). A merge that fails and rolls
 * itself back deletes its record. `undo` is a compare-and-set on the stored
 * status (claimKv), so two tabs can't both run it; from `running` or
 * `undoing` only once stuck (quiet for MERGE_QUIET_MS, or an error
 * recorded). Undo is safe to run again: what it re-created is remembered.
 */
export const MERGE = defineMachine({
  name: 'merge',
  states: ['running', 'done', 'undoing', 'undone'],
  events: {
    finish: { from: ['running'], to: 'done', by: ['system'] },
    undo: { from: ['done', 'running', 'undoing'], to: 'undoing', by: ['admin'] },
    undone: { from: ['undoing'], to: 'undone', by: ['system'] },
  },
})
export type MergeStatus = (typeof MERGE.states)[number]

/** A merge, or its undo, takes seconds: this long without finishing, its request died. */
export const MERGE_QUIET_MS = 2 * 60_000

export interface MergeLog {
  id: string
  status: MergeStatus
  /** Why it stopped part-way: the merge, or its own rollback, failed. */
  error?: string
  at: string
  by: { id: number; name: string }
  kept: { id: number; name: string; slug: string }
  removed: { id: number; name: string; slug: string }
  /** The duplicate's record as it was. */
  removedDoc: Doc
  counts: {
    parentLinks: number
    droppedLinks: number
    partnerships: number
    droppedPartnerships: number
    entries: number
    messages: number
    accounts: number
    submissions: number
  }
  article?: ArticleChoice | 'moved'
  warnings: string[]
  steps: MergeStep[]
  undone?: {
    at: string
    by: { id: number; name: string }
    personId: number
    slug: string
    skipped: number
    /** Profile photos that had been removed since the merge, so they weren't put back. */
    photosGone?: number
  }
  /** While undoing: when it started, why it stopped if it did, and the records it has re-created so far (step index → new id). */
  undoing?: { at: string; by: { id: number; name: string }; error?: string; recreated?: Record<string, number> }
}

/** Where a merge stands for its page: stuck (died part-way), and whether Undo is offered. */
export function mergeView(log: Pick<MergeLog, 'status' | 'at' | 'error' | 'undoing'>, now = Date.now()) {
  const stuck =
    (log.status === 'running' && (Boolean(log.error) || isStale(log.at, MERGE_QUIET_MS, now))) ||
    (log.status === 'undoing' && (Boolean(log.undoing?.error) || isStale(log.undoing?.at, MERGE_QUIET_MS, now)))
  return { status: log.status, stuck, busy: (log.status === 'running' || log.status === 'undoing') && !stuck, canUndo: log.status === 'done' || stuck }
}

export const MERGE_KEY = 'merge:'

/**
 * Save a merge record. Not `payload.kv.set`: in Payload 3.92 its upsert on
 * SQLite only updates an existing key and silently writes nothing for a new
 * one, so the record is written to the key-value collection directly.
 */
async function saveLog(payload: Payload, log: MergeLog) {
  const key = `${MERGE_KEY}${log.id}`
  const common = { collection: 'payload-kv', depth: 0, overrideAccess: true } as const
  const existing = await payload.find({ ...common, where: { key: { equals: key } }, limit: 1, pagination: false })
  const data = log as never
  if (existing.docs[0]) await payload.update({ ...common, id: existing.docs[0].id, data: { data } })
  else await payload.create({ ...common, data: { key, data } })
}

async function deleteLog(payload: Payload, id: string) {
  await payload.delete({ collection: 'payload-kv', where: { key: { equals: `${MERGE_KEY}${id}` } }, overrideAccess: true })
}

/** Record fields that point at people, so undo can point them at the restored duplicate. */
const PERSON_FIELDS = new Set(['parent', 'child', 'personA', 'personB', 'person', 'requestedPerson', 'subjects', 'sourcePerson', 'about', 'toldBy'])

const userName = (user: User) => user.name || user.email

/** Strips what Payload manages itself, so a document can be created again. */
function contentOf(doc: Doc): Doc {
  const { id: _id, createdAt: _c, updatedAt: _u, _status: _s, ...data } = doc
  const strip = (rows: unknown) => (Array.isArray(rows) ? rows.map(({ id: _rowId, ...row }) => row) : rows)
  if ('nicknames' in data) data.nicknames = strip(data.nicknames)
  if ('placesLived' in data) data.placesLived = strip(data.placesLived)
  return data
}

/** A field's value in a form that compares reliably (no array row ids, ids as numbers). */
function comparable(field: string, value: unknown): unknown {
  if (field === 'nicknames') return ((value as { name: string }[] | null) ?? []).map((n) => n.name)
  if (field === 'placesLived') return ((value as { place: string; years?: string | null }[] | null) ?? []).map((p) => [p.place, p.years ?? null])
  if (PERSON_FIELDS.has(field) || field === 'photo') {
    return Array.isArray(value) ? value.map((v) => Number(refId(v))) : value == null ? null : Number(refId(value as number))
  }
  if (value && typeof value === 'object' && 'precision' in value) {
    const d = value as { value?: string | null; precision?: string | null; circa?: boolean | null }
    return d.value ? [d.value, d.precision ?? 'year', Boolean(d.circa)] : null
  }
  return value ?? null
}
const same = (field: string, a: unknown, b: unknown) => JSON.stringify(comparable(field, a)) === JSON.stringify(comparable(field, b))

// ---------- Loading ----------

export interface LoadedMerge {
  ctx: MergeContext
  /** Documents the merge may change or delete, as stored, by `collection:id`. */
  docs: Map<string, Doc>
}

const key = (collection: string, id: number | string) => `${collection}:${id}`
const num = (ref: unknown) => (ref == null ? null : Number(refId(ref as number)))

/**
 * Everything the plan needs about two published people. Returns null when
 * either doesn't exist. Family-scale: the whole published tree is loaded
 * once (as What's missing does) for the ancestry checks.
 */
export async function loadMerge(payload: Payload, keptId: number, removedId: number): Promise<LoadedMerge | null> {
  const common = { overrideAccess: true, depth: 0, pagination: false } as const
  const ids = [keptId, removedId]
  const people = await Promise.all(
    ids.map((id) => payload.findByID({ collection: 'people', id, depth: 0, overrideAccess: true }).catch((): null => null)),
  )
  const [kept, removed] = people
  if (!kept || !removed) return null
  const published = { _status: { equals: 'published' } } as const

  const [everyone, links, partnerships, entries, articles, messages, accounts, submissions] = await Promise.all([
    payload.find({ collection: 'people', where: published, ...common, select: { displayName: true, givenName: true, gender: true } }),
    payload.find({ collection: 'parent-links', where: published, ...common }),
    payload.find({ collection: 'partnerships', where: published, ...common }),
    payload.find({
      collection: 'entries',
      where: { or: [{ subjects: { in: [removedId] } }, { sourcePerson: { equals: removedId } }] },
      ...common,
    }),
    payload.find({ collection: 'articles', where: { person: { in: ids } }, ...common }),
    payload.find({ collection: 'discussion-messages', where: { person: { equals: removedId } }, ...common, select: { person: true } }),
    payload.find({ collection: 'users', where: { or: [{ person: { in: ids } }, { requestedPerson: { in: ids } }] }, ...common }),
    // Matches inside proposals can't be queried; there are only ever a few dozen submissions.
    payload.find({ collection: 'tell-submissions', ...common, select: { about: true, toldBy: true, proposal: true, applied: true } }),
  ])

  const docs = new Map<string, Doc>()
  const keep = (collection: string, list: { id: number }[]) => {
    for (const d of list) docs.set(key(collection, d.id), d as unknown as Doc)
  }
  keep('people', [kept, removed])
  keep('parent-links', links.docs.filter((l) => ids.includes(num(l.parent)!) || ids.includes(num(l.child)!)))
  keep('partnerships', partnerships.docs.filter((p) => ids.includes(num(p.personA)!) || ids.includes(num(p.personB)!)))
  keep('entries', entries.docs)
  keep('articles', articles.docs)
  keep('discussion-messages', messages.docs)
  keep('users', accounts.docs)
  keep('tell-submissions', submissions.docs)

  const ctx: MergeContext = {
    kept: kept as Person,
    removed: removed as Person,
    people: everyone.docs.map((p) => ({
      id: p.id,
      name: p.displayName || p.givenName,
      gender: (p.gender ?? 'unknown') as Gender,
    })),
    parentLinks: links.docs.map((l) => ({ id: l.id, parent: num(l.parent)!, child: num(l.child)!, kind: l.kind as ParentKind })),
    partnerships: partnerships.docs.map((p) => ({
      id: p.id,
      a: num(p.personA)!,
      b: num(p.personB)!,
      order: p.order,
      start: p.start,
      end: p.end,
      endReason: (p.endReason ?? null) as PartnershipEnd | null,
    })),
    entries: entries.docs.map((e) => ({
      id: e.id,
      subjects: (e.subjects ?? []).map((s) => num(s)!),
      sourcePerson: num(e.sourcePerson),
    })),
    articles: articles.docs.map((a) => ({ id: a.id, person: num(a.person)! })),
    messages: messages.docs.map((m) => m.id),
    accounts: accounts.docs.map((u) => ({ id: u.id, email: u.email, person: num(u.person), requestedPerson: num(u.requestedPerson) })),
    submissions: submissions.docs.map((s) => ({
      id: s.id,
      about: (s.about ?? []).map((p) => num(p)!),
      toldBy: num(s.toldBy),
      proposal: s.proposal,
      applied: s.applied,
    })),
    pending: [],
  }
  const touched = (collection: string) =>
    [...docs.keys()].filter((k) => k.startsWith(`${collection}:`)).map((k) => Number(k.slice(collection.length + 1)))
  ctx.pending = await pendingInvolving(payload, ids, (c) => touched(c))
  return { ctx, docs }
}

/**
 * What the admin saw: every record the merge would touch and when it last
 * changed. The merge only goes ahead if this still matches.
 */
export function mergeStamp(loaded: LoadedMerge): string {
  const seen = [...loaded.docs].map(([k, doc]) => `${k}@${String(doc.updatedAt)}`).sort()
  seen.push(`pending:${loaded.ctx.pending.length}`)
  return createHash('sha256').update(seen.join('\n')).digest('hex').slice(0, 32)
}

/** Changes waiting for review: the same test as everywhere (LATEST_DRAFT in src/lib/moderation.ts). */
const draftLatest: Where[] = LATEST_DRAFT

/** What a version or a change is called in the review queue. */
const titleOf = (version: Doc) => {
  const title = version.label ?? version.title ?? version.displayName ?? version.givenName
  return title == null ? undefined : String(title)
}

/**
 * Changes waiting for review that involve these people: drafts that name
 * them (new or edited people, links, partnerships, articles and posts), and
 * pending edits to any record the merge would change. A live write would
 * bury a pending draft, so the merge waits until they're decided.
 */
export async function pendingInvolving(payload: Payload, people: number[], records: (collection: ModeratedSlug) => number[]) {
  const naming: Record<ModeratedSlug, Where> = {
    people: { parent: { in: people } },
    'parent-links': { or: [{ 'version.parent': { in: people } }, { 'version.child': { in: people } }] },
    partnerships: { or: [{ 'version.personA': { in: people } }, { 'version.personB': { in: people } }] },
    articles: { 'version.person': { in: people } },
    entries: { or: [{ 'version.subjects': { in: people } }, { 'version.sourcePerson': { in: people } }] },
  }
  const found = new Map<string, { collection: ModeratedSlug; id: string; title?: string }>()
  const add = (collection: ModeratedSlug, docs: { parent: unknown; version: unknown }[]) => {
    for (const v of docs) {
      const id = String(refId(v.parent as number))
      found.set(key(collection, id), { collection, id, title: titleOf(v.version as Doc) })
    }
  }
  for (const collection of MODERATED) {
    const named = await payload.findVersions({
      collection,
      where: { and: [...draftLatest, naming[collection]] },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
    add(collection, named.docs)
    for (const part of chunks(records(collection), MAX_IN)) {
      const edits = await payload.findVersions({
        collection,
        where: { and: [...draftLatest, { parent: { in: part } }] },
        pagination: false,
        depth: 0,
        overrideAccess: true,
      })
      add(collection, edits.docs)
    }
  }
  return [...found.values()]
}

// ---------- Writing ----------

class Writer {
  steps: MergeStep[] = []
  /** `planOnly`: record the steps without writing anything (for the merge record written up front). */
  constructor(
    private payload: Payload,
    private user: User,
    private planOnly = false,
  ) {}

  private get common() {
    return { user: this.user, overrideAccess: true, depth: 0, context: { [TRUSTED_IMPORT]: true } } as const
  }

  /** Change some fields, remembering what they were. Moderated records stay published. */
  async update(collection: CollectionSlug, id: number, data: Doc, current: Doc) {
    const before = Object.fromEntries(Object.keys(data).map((f) => [f, current[f] ?? null]))
    if (this.planOnly) {
      this.steps.push({ op: 'update', collection, id, before, after: data })
      return
    }
    await this.payload.update({
      collection,
      id,
      data: isModerated(collection) ? { ...data, _status: 'published' } : data,
      ...this.common,
    } as Parameters<Payload['update']>[0])
    if (isModerated(collection)) await markLatestVersion(this.payload, collection, id, MERGED)
    this.steps.push({ op: 'update', collection, id, before, after: data })
  }

  async delete(collection: CollectionSlug, id: number, current: Doc) {
    if (!this.planOnly) await this.payload.delete({ collection, id, ...this.common })
    this.steps.push({ op: 'delete', collection, id, doc: contentOf(current) })
  }

  /** Create a record again (published, if moderated). Returns its new id. */
  async create(collection: CollectionSlug, data: Doc): Promise<number> {
    const doc = await this.payload.create({
      collection,
      data: isModerated(collection) ? { ...data, _status: 'published' } : data,
      ...this.common,
    } as Parameters<Payload['create']>[0])
    if (isModerated(collection)) await markLatestVersion(this.payload, collection, doc.id, MERGED)
    return Number(doc.id)
  }
}

/**
 * Merge the duplicate into the kept person, as checked by planMerge: move or
 * drop their links, re-point everything that names them, update the kept
 * person, delete the duplicate, and record it all. All or nothing: a failure
 * puts back what was done before the error is reported.
 */
export async function applyMerge(payload: Payload, loaded: LoadedMerge, plan: MergePlan, user: User, t: LibTranslator): Promise<MergeLog> {
  if (plan.errors.length) throw new Error(t('merge.fixFirst'))
  const { ctx, docs } = loaded
  const [K, R] = [ctx.kept.id, ctx.removed.id]
  const doc = (collection: string, id: number) => docs.get(key(collection, id))!
  const removedName = ctx.removed.displayName || ctx.removed.givenName
  let article: MergeLog['article']

  /** Every write of the merge, in order; run once to plan, once for real. */
  const writeAll = async (w: Writer) => {
    for (const l of plan.dropLinks) await w.delete('parent-links', l.id, doc('parent-links', l.id))
    for (const d of plan.dropPartnerships) {
      if (Object.keys(d.fill).length) await w.update('partnerships', d.into, d.fill, doc('partnerships', d.into))
      await w.delete('partnerships', d.row.id, doc('partnerships', d.row.id))
    }
    for (const l of plan.links) await w.update('parent-links', l.id, { [l.field]: K }, doc('parent-links', l.id))
    for (const p of plan.partnerships) await w.update('partnerships', p.id, { [p.field]: K }, doc('partnerships', p.id))
    for (const e of plan.entries) {
      await w.update('entries', e.id, { subjects: e.subjects, sourcePerson: e.sourcePerson }, doc('entries', e.id))
    }

    if (plan.article.kind === 'move') {
      await w.update('articles', plan.article.id, { person: K, submittedBy: user.id }, doc('articles', plan.article.id))
      article = 'moved'
    } else if (plan.article.kind === 'both') {
      const { keptId, removedId, choice } = plan.article
      const [mine, theirs] = [doc('articles', keptId), doc('articles', removedId)]
      // The text not kept stays in this merge's record (the deleted article's step).
      const body = choice === 'append' ? appendArticle(mine.body, theirs.body, t('merge.articleHeading', { name: removedName })) : choice === 'removed' ? theirs.body : undefined
      if (body !== undefined) await w.update('articles', keptId, { body, submittedBy: user.id }, mine)
      await w.delete('articles', removedId, theirs)
      article = choice
    }

    for (const id of plan.messages) await w.update('discussion-messages', id, { person: K }, doc('discussion-messages', id))
    for (const a of plan.accounts) await w.update('users', a.id, a.data, doc('users', a.id))
    for (const s of plan.submissions) await w.update('tell-submissions', s.id, s.data, doc('tell-submissions', s.id))

    if (Object.keys(plan.data).length) {
      await w.update('people', K, { ...plan.data, submittedBy: user.id }, doc('people', K))
    }
    // Refused by the People delete guard if anything still names them, which undoes the lot.
    await w.delete('people', R, doc('people', R))
  }

  // The record first (MERGE `running`), with every step planned, so a merge that dies part-way can be undone.
  const planned = new Writer(payload, user, true)
  await writeAll(planned)
  const log: MergeLog = {
    id: randomUUID(),
    status: 'running',
    at: new Date().toISOString(),
    by: { id: user.id, name: userName(user) },
    kept: { id: K, name: ctx.kept.displayName || ctx.kept.givenName, slug: ctx.kept.slug ?? '' },
    removed: { id: R, name: removedName, slug: ctx.removed.slug ?? '' },
    removedDoc: contentOf(doc('people', R)),
    counts: {
      parentLinks: plan.links.length,
      droppedLinks: plan.dropLinks.length,
      partnerships: plan.partnerships.length,
      droppedPartnerships: plan.dropPartnerships.length,
      entries: plan.entries.length,
      messages: plan.messages.length,
      accounts: plan.accounts.length,
      submissions: plan.submissions.length,
    },
    article,
    warnings: plan.warnings,
    steps: planned.steps,
  }
  await saveLog(payload, log)

  const w = new Writer(payload, user)
  try {
    await writeAll(w)
  } catch (error) {
    try {
      const r = await revertSteps(payload, w.steps, user, R)
      if (r.skipped) payload.logger.error({ skipped: r.skipped }, 'Merge rollback skipped changed records')
      // Rolled back: nothing happened, so there's nothing to record.
      await deleteLog(payload, log.id)
    } catch (undoError) {
      payload.logger.error({ err: undoError }, 'Could not undo a failed merge')
      // Left `running`, with why: its page offers Undo, which puts back what did happen.
      await saveLog(payload, { ...log, error: error instanceof Error ? error.message : String(error) }).catch(() => {})
    }
    throw error
  }
  await claimKv(payload, MERGE, 'finish', `${MERGE_KEY}${log.id}`)
  return { ...log, status: 'done' }
}

/**
 * Put back recorded steps, newest first. A deleted record is created again
 * (the duplicate person first, under a new id that the older steps are
 * pointed at). A changed field is put back only where it still holds what
 * the merge set, so later edits aren't lost; those records are counted as
 * skipped.
 */
async function revertSteps(
  payload: Payload,
  steps: MergeStep[],
  user: User,
  removedId: number,
  { recreated = {}, onRecreated = async () => {} }: { recreated?: Record<string, number>; onRecreated?: (index: number, id: number) => Promise<void> } = {},
) {
  const w = new Writer(payload, user)
  let personId = removedId
  let slug = ''
  let skipped = 0
  let photosGone = 0
  // A profile photo that no longer exists can't be put back (the database refuses the reference,
  // and the undo would fail every time): the person comes back without it. The nightly cleanup
  // keeps such photos while the merge can be undone (mediaHeldByMerges); this is for one removed by hand.
  const withoutLostPhoto = async (collection: CollectionSlug, data: Doc) => {
    const photo = collection === 'people' ? num(data.photo) : null
    if (photo == null) return data
    const exists = await payload.count({ collection: 'media', where: { id: { equals: photo } }, overrideAccess: true })
    if (exists.totalDocs) return data
    photosGone++
    const { photo: _gone, ...rest } = data
    return rest
  }
  const remap = (field: string, value: unknown): unknown => {
    if (personId === removedId) return value
    if (field === 'proposal') return repointProposal(value, removedId, personId)
    if (field === 'applied') return repointApplied(value, removedId, personId)
    if (!PERSON_FIELDS.has(field)) return value
    const one = (v: unknown) => (num(v) === removedId ? personId : v)
    return Array.isArray(value) ? value.map(one) : one(value)
  }
  const remapDoc = (doc: Doc) => Object.fromEntries(Object.entries(doc).map(([f, v]) => [f, remap(f, v)]))

  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]
    if (step.op === 'delete') {
      const again = recreated[String(index)]
      if (again !== undefined) {
        // Re-created by an earlier run of this undo that stopped part-way.
        if (step.collection === 'people') {
          personId = again
          slug = String((await payload.findByID({ collection: 'people', id: again, depth: 0, overrideAccess: true })).slug)
        }
        continue
      }
      // Never deleted: the merge stopped before this step.
      if (await payload.findByID({ collection: step.collection, id: step.id, depth: 0, overrideAccess: true }).catch((): null => null)) continue
      const data = await withoutLostPhoto(step.collection, remapDoc(step.doc))
      if (step.collection === 'people') {
        // Their old address, unless someone has taken it since.
        const taken = await payload.count({ collection: 'people', where: { slug: { equals: data.slug } }, overrideAccess: true })
        if (taken.totalDocs) delete data.slug
        personId = await w.create('people', data)
        slug = String((await payload.findByID({ collection: 'people', id: personId, depth: 0, overrideAccess: true })).slug)
        await onRecreated(index, personId)
      } else {
        await onRecreated(index, await w.create(step.collection, data))
      }
      continue
    }
    const current = (await payload
      .findByID({ collection: step.collection, id: step.id, depth: 0, overrideAccess: true })
      .catch((): null => null)) as unknown as Doc | null
    if (!current) {
      skipped++
      continue
    }
    const changed: Doc = {}
    for (const [field, value] of Object.entries(step.after)) {
      if (field === 'submittedBy') continue
      if (same(field, current[field], value)) changed[field] = remap(field, step.before[field])
    }
    if (Object.keys(changed).length < Object.keys(step.after).filter((f) => f !== 'submittedBy').length) skipped++
    const data = await withoutLostPhoto(step.collection, changed)
    if (Object.keys(data).length) await w.update(step.collection, step.id, data, current)
  }
  return { personId, slug, skipped, photosGone }
}

// ---------- Records and undo ----------

/** Every merge record, newest first. Merges are rare; this is one small query. */
export async function mergeLogs(payload: Payload): Promise<MergeLog[]> {
  const { docs } = await payload.find({
    collection: 'payload-kv',
    where: { key: { like: MERGE_KEY } },
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  return docs
    .filter((d) => d.key.startsWith(MERGE_KEY))
    .map((d) => d.data as unknown as MergeLog)
    .sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Profile photos that undoing a merge would put back. Once the duplicate is
 * deleted (and their versions with them) no record shows their photo, only
 * the merge's steps do, so the cleanup of unattached files
 * (src/lib/uploads.ts) asks here before removing one. Held until the merge
 * is undone, when the person who came back holds it again.
 */
export async function mediaHeldByMerges(payload: Payload): Promise<Set<number>> {
  const held = new Set<number>()
  for (const log of await mergeLogs(payload)) {
    if (log.status === 'undone') continue
    for (const step of log.steps ?? []) {
      if (step.collection !== 'people') continue
      const photo = num((step.op === 'delete' ? step.doc : step.before).photo)
      if (photo != null) held.add(photo)
    }
  }
  return held
}

export async function mergeLog(payload: Payload, id: string): Promise<MergeLog | null> {
  return /^[0-9a-f-]{36}$/.test(id) ? payload.kv.get<MergeLog>(`${MERGE_KEY}${id}`) : null
}

/**
 * Undo a merge: the duplicate comes back (with a new id, under their old
 * address if it's free), with their links, memories, article, messages and
 * accounts, and the kept person's fields go back where nobody has changed
 * them since. Anything added to the kept person after the merge stays with
 * them. Refused while changes involving the kept person wait for review.
 * Also undoes a merge that died part-way, and finishes an undo that did.
 */
export async function undoMerge(payload: Payload, log: MergeLog, user: User, t: LibTranslator): Promise<MergeLog> {
  const view = mergeView(log)
  if (!view.canUndo) throw new Error(t(log.status === 'undone' ? 'merge.alreadyUndone' : 'merge.busy'))
  const kept = await payload.findByID({ collection: 'people', id: log.kept.id, depth: 0, overrideAccess: true }).catch((): null => null)
  if (!kept) throw new Error(t('merge.keptGone', { name: log.kept.name }))
  const records = (collection: ModeratedSlug) =>
    log.steps.filter((s) => s.op === 'update' && s.collection === collection).map((s) => s.id)
  const pending = await pendingInvolving(payload, [log.kept.id], records)
  if (pending.length) {
    const titles = [...new Set(pending.map((c) => c.title ?? t('moderation.untitled')))]
    throw new Error(t('merge.pending', { count: pending.length, changes: titles.slice(0, 6).join(', ') }))
  }

  // Claim it (MERGE `undo`): of two tabs, one goes ahead. Taking over a stuck undo only if no one else just did.
  const by = { id: user.id, name: userName(user) }
  const undoing: NonNullable<MergeLog['undoing']> = { recreated: {}, ...log.undoing, at: new Date().toISOString(), by, error: undefined }
  const claimed = await claimKv(payload, MERGE, 'undo', `${MERGE_KEY}${log.id}`, {
    from: [log.status],
    patch: { undoing: { ...undoing, error: null } },
    ...(log.status === 'undoing' ? { match: { '$.undoing.at': log.undoing?.at ?? null } } : {}),
  })
  if (!claimed) throw new Error(t('merge.busy'))

  let current: MergeLog = { ...log, status: 'undoing', undoing }
  try {
    const { personId, slug, skipped, photosGone } = await revertSteps(payload, log.steps, user, log.removed.id, {
      recreated: undoing.recreated,
      // Remembered at once, so an undo that stops part-way doesn't bring anyone back twice.
      onRecreated: async (index, id) => {
        current = { ...current, undoing: { ...current.undoing!, recreated: { ...current.undoing!.recreated, [index]: id } } }
        await saveLog(payload, current)
      },
    })
    const undone: MergeLog = {
      ...current,
      status: nextState(MERGE, 'undone', current.status),
      undone: { at: new Date().toISOString(), by, personId, slug, skipped, ...(photosGone ? { photosGone } : {}) },
    }
    await saveLog(payload, undone)
    return undone
  } catch (error) {
    // Stays `undoing`, with why: the page offers to finish it.
    await saveLog(payload, { ...current, undoing: { ...current.undoing!, error: error instanceof Error ? error.message : String(error) } }).catch(() => {})
    throw error
  }
}
