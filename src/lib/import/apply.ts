import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'

import type { Payload, Where } from 'payload'

import { IMPORT_PREFIX } from '@/lib/changeSets'
import { claim } from '@/lib/stateMachine'
import { chunks, MAX_IN } from '@/lib/chunks'
import { refId } from '@/lib/family/load'
import type { LibTranslator } from '@/lib/translator'
import type { Import, Person, User } from '@/payload-types'
import type { FieldChange, ImportDiff } from './diff'
import { STEP_SIZE } from './limits'
import { IMPORT, importState, type ImportState } from './status'
import type { ImportPerson, ImportPlan } from './plan'
import { IMPORT_FIELDS, importable, same, sheetValues, storable, type ImportField, type Values } from './values'

/** Tells validators the import was already checked as a whole (see ParentLinks). */
export const TRUSTED_IMPORT = 'trustedImport'

export { IMPORT_PREFIX }

export { STEP_SIZE }

const common = (user?: User) => ({ user, overrideAccess: true, depth: 0, context: { [TRUSTED_IMPORT]: true } }) as const

/** The sheet keys of people created by an import, so a later import finds them again. */
export interface Keyed {
  source: string
  fields: readonly ImportField[]
}

/**
 * Create a checked plan's people, parent links and partnerships, published
 * and tagged with `changeSet` (which also becomes their `origin`, so undo
 * finds them after later edits). `existing` maps keys of people already in the
 * tree to their ids, so "Tell the wiki" can link new people to them. With
 * `keyed`, people remember their sheet key and what the sheet said.
 * Returns the id for every key.
 */
export async function createAll(
  payload: Payload,
  plan: Pick<ImportPlan, 'people' | 'parentLinks' | 'partnerships'>,
  user: User,
  changeSet: string,
  existing: Map<string, number> = new Map(),
  keyed?: Keyed,
) {
  const ids = new Map<string, number>(existing)

  for (const p of plan.people) {
    const doc = await payload.create({
      ...common(user),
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
        ...(keyed && { importSource: keyed.source, importKey: p.key, importedValues: snapshotOf(p, keyed.fields) }),
        changeSet,
        _status: 'published',
      },
    })
    ids.set(p.key, doc.id)
  }

  for (const l of plan.parentLinks) {
    await payload.create({
      ...common(user),
      collection: 'parent-links',
      data: { parent: ids.get(l.parentKey)!, child: ids.get(l.childKey)!, kind: l.kind, changeSet, _status: 'published' },
    })
  }

  for (const p of plan.partnerships) {
    await payload.create({
      ...common(user),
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

/** What the sheet says about someone, remembered for the next import. */
export const snapshotOf = (p: ImportPerson, fields: readonly ImportField[]) => {
  const values = sheetValues(p)
  return Object.fromEntries(fields.map((f) => [f, values[f]])) as Values
}

// ---------- Signed steps ----------

/**
 * One record to write, as checked: the JSON and an HMAC of it. The browser
 * holds the checked plan between requests and sends it back a step at a
 * time; the signature means a step writes only what the server checked.
 */
export interface Signed {
  d: string
  s: string
}

export type Stage = 'create' | 'update' | 'parentLinks' | 'partnerships'

export interface ImportOps {
  create: Signed[]
  update: Signed[]
  parentLinks: Signed[]
  partnerships: Signed[]
}

interface CreateOp {
  person: ImportPerson
  fields: ImportField[]
}
interface UpdateOp {
  id: number
  name: string
  changes: FieldChange[]
  snapshot: Values
}

const mac = (payload: Payload, source: string, stage: Stage, data: string) =>
  createHmac('sha256', payload.secret).update(`${source}\n${stage}\n${data}`).digest('base64url')

function sign(payload: Payload, source: string, stage: Stage, value: unknown): Signed {
  const d = JSON.stringify(value)
  return { d, s: mac(payload, source, stage, d) }
}

function verify<T>(payload: Payload, source: string, stage: Stage, item: Signed, t: LibTranslator): T {
  const expected = Buffer.from(mac(payload, source, stage, String(item?.d)))
  const given = Buffer.from(String(item?.s))
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new Error(t('import.notChecked'))
  return JSON.parse(item.d) as T
}

/** The checked diff as steps the browser sends back. */
export function signOps(payload: Payload, source: string, diff: ImportDiff, fields: ImportField[]): ImportOps {
  return {
    create: diff.create.map((person) => sign(payload, source, 'create', { person, fields } satisfies CreateOp)),
    update: diff.update.map((u) =>
      sign(payload, source, 'update', { id: u.id, name: u.name, changes: u.changes, snapshot: u.snapshot } satisfies UpdateOp),
    ),
    parentLinks: diff.parentLinks.map((l) => sign(payload, source, 'parentLinks', l)),
    partnerships: diff.partnerships.map((m) => sign(payload, source, 'partnerships', m)),
  }
}

type Created = {
  people: number[]
  parentLinks: number[]
  partnerships: number[]
}

/** A person an import updated: only the fields it wrote, as they were and as it left them. */
type Changed = {
  id: number
  name: string
  before: Values
  after: Values
  snapshotBefore: Values | null
  snapshotAfter: Values
}

const createdOf = (record: Pick<Import, 'created'>): Created => ({
  people: [],
  parentLinks: [],
  partnerships: [],
  ...(record.created as Partial<Created> | null),
})
const changedOf = (record: Pick<Import, 'changed'>) => (record.changed as Changed[] | null) ?? []

async function findRecord(payload: Payload, changeSet: string) {
  const { docs } = await payload.find({
    collection: 'imports',
    where: { changeSet: { equals: changeSet } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  return docs[0]
}

/** Remember the sheet (and its Google link) and open the import's record. Returns its change set. */
export async function startImport(payload: Payload, user: User, source: string, sheetUrl?: string) {
  await rememberSource(payload, source, sheetUrl)
  const changeSet = `${IMPORT_PREFIX}${randomUUID()}`
  await payload.create({
    collection: 'imports',
    data: { changeSet, source, status: 'applying', createdBy: user.id, created: { people: [], parentLinks: [], partnerships: [] }, changed: [] },
    overrideAccess: true,
  })
  return changeSet
}

/** The sheet's name, and its Google link when it came from one, for next time. */
export async function rememberSource(payload: Payload, name: string, sheetUrl?: string) {
  const { docs } = await payload.find({ collection: 'import-sources', where: { name: { equals: name } }, limit: 1, depth: 0, overrideAccess: true })
  const existing = docs[0]
  if (!existing) {
    await payload.create({ collection: 'import-sources', data: { name, sheetUrl }, overrideAccess: true })
  } else if (sheetUrl && existing.sheetUrl !== sheetUrl) {
    await payload.update({ collection: 'import-sources', id: existing.id, data: { sheetUrl }, overrideAccess: true })
  }
}

/** People of this sheet with these keys, as key → id. */
async function idsForKeys(payload: Payload, source: string, keys: string[]) {
  const ids = new Map<string, number>()
  for (const part of chunks([...new Set(keys)])) {
    const { docs } = await payload.find({
      collection: 'people',
      where: { and: [{ importSource: { equals: source } }, { importKey: { in: part } }] },
      pagination: false,
      depth: 0,
      select: { importKey: true },
      overrideAccess: true,
    })
    for (const d of docs) if (d.importKey && !ids.has(d.importKey)) ids.set(d.importKey, d.id)
  }
  return ids
}

/** People among `ids` with a change waiting for review (anyone's, the admin's own included). */
export async function pendingPeople(payload: Payload, ids: number[]) {
  const pending = new Set<number>()
  // `parent` is a relationship, bound twice.
  for (const part of chunks(ids, MAX_IN / 2)) {
    const { docs } = await payload.findVersions({
      collection: 'people',
      where: { and: [{ parent: { in: part } }, { latest: { equals: true } }, { 'version._status': { equals: 'draft' } }] },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
    for (const v of docs) pending.add(Number(refId(v.parent as number)))
  }
  return pending
}

/**
 * Write one batch of a checked import. `useSheet` lists, per person, the
 * conflicting fields where the admin chose the sheet's value; elsewhere a
 * conflict keeps the wiki's. Returns notes on anything left alone.
 */
export async function importStep(
  payload: Payload,
  user: User,
  changeSet: string,
  stage: Stage,
  items: Signed[],
  useSheet: Record<string, ImportField[]>,
  t: LibTranslator,
): Promise<{ notes: string[] }> {
  const record = await findRecord(payload, changeSet)
  // IMPORT `step`: only while applying (not once an undo of a stopped import has started).
  if (!record || record.status !== 'applying' || !record.source) throw new Error(t('import.notAnImport'))
  if (items.length > STEP_SIZE) throw new Error(t('import.notChecked'))
  const source = record.source
  const created = createdOf(record)
  const changed = changedOf(record)
  const notes: string[] = []

  switch (stage) {
    case 'create': {
      const ops = items.map((item) => verify<CreateOp>(payload, source, stage, item, t))
      // A step sent twice (a retry) mustn't create anyone twice.
      const existing = await idsForKeys(payload, source, ops.map((op) => op.person.key))
      for (const op of ops) {
        if (existing.has(op.person.key)) continue
        const ids = await createAll(payload, { people: [op.person], parentLinks: [], partnerships: [] }, user, changeSet, new Map(), {
          source,
          fields: op.fields,
        })
        created.people.push(ids.get(op.person.key)!)
      }
      break
    }
    case 'update': {
      const ops = items.map((item) => verify<UpdateOp>(payload, source, stage, item, t))
      const ids = ops.map((op) => op.id)
      const pending = await pendingPeople(payload, ids)
      const { docs } = await payload.find({ collection: 'people', where: { id: { in: ids } }, pagination: false, depth: 0, overrideAccess: true })
      const byId = new Map(docs.map((d) => [d.id, d as unknown as Record<string, unknown>]))
      // A step sent twice (a retry) mustn't record anyone twice: undo would
      // then put back the first write's result.
      const done = new Set(changed.map((c) => c.id))
      // Worked out first and recorded before anything is written, so an undo
      // after a step killed part-way still knows every change it may have made
      // (a field is put back only where it holds what the import wrote).
      const writes: { id: number; data: Record<string, unknown>; snapshot: Values }[] = []
      for (const op of ops) {
        const doc = byId.get(op.id)
        if (!doc || done.has(op.id)) continue
        if (pending.has(op.id) || doc._status !== 'published') {
          notes.push(t('import.skippedPending', { name: op.name }))
          continue
        }
        const before: Values = {}
        const after: Values = {}
        const data: Record<string, unknown> = {}
        for (const change of op.changes) {
          if (change.conflict && !useSheet[String(op.id)]?.includes(change.field)) continue
          const now = importable(change.field, doc[change.field])
          // Edited again between the check and now: that edit stays.
          if (!same(now, change.wiki)) {
            notes.push(t('import.changedSinceCheck', { name: op.name, field: t(`import.fields.${change.field}`) }))
            continue
          }
          before[change.field] = now
          after[change.field] = change.sheet
          data[change.field] = storable(change.field, change.sheet)
        }
        writes.push({ id: op.id, data, snapshot: op.snapshot })
        changed.push({
          id: op.id,
          name: op.name,
          before,
          after,
          snapshotBefore: (doc.importedValues as Values | null) ?? null,
          snapshotAfter: op.snapshot,
        })
      }
      await payload.update({ collection: 'imports', id: record.id, data: { changed }, overrideAccess: true })
      for (const w of writes) {
        await payload.update({
          ...common(user),
          collection: 'people',
          id: w.id,
          data: { ...w.data, importedValues: w.snapshot, _status: 'published' } as Partial<Person>,
        })
      }
      break
    }
    case 'parentLinks': {
      const ops = items.map((item) => verify<ImportPlan['parentLinks'][number]>(payload, source, stage, item, t))
      const ids = await idsForKeys(payload, source, ops.flatMap((l) => [l.parentKey, l.childKey]))
      for (const l of ops) {
        const [parent, child] = [ids.get(l.parentKey), ids.get(l.childKey)]
        if (!parent || !child) continue
        const exists = await payload.count({
          collection: 'parent-links',
          where: { and: [{ parent: { equals: parent } }, { child: { equals: child } }] },
          overrideAccess: true,
        })
        if (exists.totalDocs) continue
        const doc = await payload.create({
          ...common(user),
          collection: 'parent-links',
          data: { parent, child, kind: l.kind, changeSet, _status: 'published' },
        })
        created.parentLinks.push(doc.id)
      }
      break
    }
    case 'partnerships': {
      const ops = items.map((item) => verify<ImportPlan['partnerships'][number]>(payload, source, stage, item, t))
      const ids = await idsForKeys(payload, source, ops.flatMap((m) => [m.aKey, m.bKey]))
      for (const m of ops) {
        const [a, b] = [ids.get(m.aKey), ids.get(m.bKey)]
        if (!a || !b) continue
        const exists = await payload.count({
          collection: 'partnerships',
          where: {
            or: [
              { and: [{ personA: { equals: a } }, { personB: { equals: b } }] },
              { and: [{ personA: { equals: b } }, { personB: { equals: a } }] },
            ],
          },
          overrideAccess: true,
        })
        if (exists.totalDocs) continue
        const doc = await payload.create({
          ...common(user),
          collection: 'partnerships',
          data: {
            personA: a,
            personB: b,
            order: m.order,
            start: m.start ?? undefined,
            end: m.end ?? undefined,
            endReason: m.endReason,
            changeSet,
            _status: 'published',
          },
        })
        created.partnerships.push(doc.id)
      }
      break
    }
    default:
      throw new Error(t('import.notChecked'))
  }

  await payload.update({ collection: 'imports', id: record.id, data: { created, changed }, overrideAccess: true })
  return { notes }
}

/** Mark an import finished; returns what it did. */
export async function finishImport(payload: Payload, changeSet: string, t: LibTranslator) {
  const record = await findRecord(payload, changeSet)
  if (!record || record.status !== 'applying') throw new Error(t('import.notAnImport'))
  await payload.update({ collection: 'imports', id: record.id, data: { status: 'done' }, overrideAccess: true })
  const created = createdOf(record)
  return {
    people: created.people.length,
    updated: changedOf(record).filter((c) => Object.keys(c.after).length).length,
    links: created.parentLinks.length,
    partnerships: created.partnerships.length,
  }
}

// ---------- Undo ----------

/**
 * Things added since the import that refer to its people. Undo deletes the
 * people, so it must refuse while any of these exist rather than strand them.
 */
async function laterReferences(payload: Payload, changeSet: string, ids: number[]) {
  const notThisImport = { or: [{ origin: { not_equals: changeSet } }, { origin: { exists: false } }] }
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

async function refuseIfReferenced(payload: Payload, changeSet: string, ids: number[], t: LibTranslator) {
  const later = await laterReferences(payload, changeSet, ids)
  if (later.size) {
    const what = [...later].map(([kind, count]) => t(`import.laterKinds.${kind}`, { count })).join(', ')
    throw new Error(t('import.stillUsed', { what }))
  }
}

export interface UndoProgress {
  done: boolean
  removed: number
  restored: number
  /** Fields edited again after the import, which undo leaves as they are. */
  kept: number
}

/**
 * Undo an import a batch at a time; call again until `done`. The first call
 * checks everything, so a refused undo changes nothing: nothing added since
 * may refer to people it created, no later import may have updated its
 * people, and no one it updated may have a change waiting for review. People
 * it updated get their earlier values back, field by field, unless the field
 * was edited again since; then everything it created (by `origin`, so a
 * batch killed before its ids were recorded is found too) is removed.
 * Imports from before re-imports existed have no record and are removed by
 * origin, as before.
 *
 * States (IMPORT in ./status.ts): starts from `done`, or from an import that
 * stopped part-way, never one still running; the first call claims
 * `undoing`, so a second tab's undo is refused; later calls (or an undo that
 * stopped part-way, run again) carry on from `undoing`. `abandon` is the
 * import's own run taking back what it wrote after a failed batch.
 */
export async function undoImport(
  payload: Payload,
  changeSet: string,
  t: LibTranslator,
  { abandon = false }: { abandon?: boolean } = {},
): Promise<UndoProgress> {
  if (!changeSet.startsWith(IMPORT_PREFIX)) throw new Error(t('import.notAnImport'))
  const record = await findRecord(payload, changeSet)
  if (!record) {
    const removed = await removeByOrigin(payload, changeSet, t)
    return { done: true, removed, restored: 0, kept: 0 }
  }
  const created = createdOf(record)
  const changed = changedOf(record)
  const state = importState(record)

  if (state === 'applying' && !abandon) throw new Error(t('import.stillRunning'))
  if (state !== 'undoing') {
    const createdPeople = [...new Set([...created.people, ...(await peopleByOrigin(payload, changeSet))])]
    await refuseIfReferenced(payload, changeSet, createdPeople, t)
    const ours = new Set([...created.people, ...changed.map((c) => c.id)])
    const later = await payload.find({
      collection: 'imports',
      where: { and: [{ createdAt: { greater_than: record.createdAt } }, { id: { not_equals: record.id } }] },
      pagination: false,
      depth: 0,
      select: { changed: true },
      overrideAccess: true,
    })
    if (later.docs.some((d) => changedOf(d).some((c) => ours.has(c.id)))) throw new Error(t('import.laterImport'))
    const pending = await pendingPeople(payload, changed.map((c) => c.id))
    if (pending.size) {
      const names = changed.filter((c) => pending.has(c.id)).map((c) => c.name)
      throw new Error(t('import.undoPending', { names: names.join(', ') }))
    }
    const claimed = await claim(payload, IMPORT, state === 'applying' ? 'abandon' : 'undo', {
      collection: 'imports',
      id: record.id,
      from: [record.status],
      // Only if nothing has touched it since this call looked (a stopped import stays stopped).
      unchangedSince: record.updatedAt,
    })
    if (!claimed) throw new Error(t('import.undoBusy'))
  }

  const progress: UndoProgress = { done: false, removed: 0, restored: 0, kept: 0 }
  if (changed.length) {
    const batch = changed.splice(0, STEP_SIZE)
    const { docs } = await payload.find({
      collection: 'people',
      where: { id: { in: batch.map((c) => c.id) } },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
    const byId = new Map(docs.map((d) => [d.id, d as unknown as Record<string, unknown>]))
    for (const c of batch) {
      const doc = byId.get(c.id)
      if (!doc) continue
      const data: Record<string, unknown> = {}
      for (const [field, value] of Object.entries(c.after) as [ImportField, unknown][]) {
        if (same(importable(field, doc[field]), value)) data[field] = storable(field, c.before[field] ?? null)
        else progress.kept++
      }
      if (same(doc.importedValues ?? null, c.snapshotAfter)) data.importedValues = c.snapshotBefore
      if (Object.keys(data).length) {
        await payload.update({ ...common(), collection: 'people', id: c.id, data: { ...data, _status: 'published' } as Partial<Person> })
      }
      if (Object.keys(c.after).length) progress.restored++
    }
    await payload.update({ collection: 'imports', id: record.id, data: { changed }, overrideAccess: true })
    return progress
  }

  // Then what it created (by origin): links before the people they point at.
  for (const slug of ['partnerships', 'parent-links', 'people'] as const) {
    const { docs } = await payload.find({
      collection: slug,
      where: { origin: { equals: changeSet } },
      limit: STEP_SIZE,
      depth: 0,
      select: {},
      overrideAccess: true,
    })
    if (!docs.length) continue
    const result = await payload.delete({ collection: slug, where: { id: { in: docs.map((d) => d.id) } }, overrideAccess: true })
    if (result.errors.length) {
      throw new Error(t('import.couldNotRemove', { errors: result.errors.map((e) => e.message).join('; ') }))
    }
    if (slug === 'people') progress.removed += result.docs.length
    // Also says the undo is still alive.
    await payload.update({ collection: 'imports', id: record.id, data: { created }, overrideAccess: true })
    return progress
  }

  await payload.delete({ collection: 'imports', id: record.id, overrideAccess: true })
  return { ...progress, done: true }
}

/** Ids of the people an import created (their origin). */
async function peopleByOrigin(payload: Payload, changeSet: string) {
  const { docs } = await payload.find({
    collection: 'people',
    where: { origin: { equals: changeSet } },
    pagination: false,
    depth: 0,
    select: {},
    overrideAccess: true,
  })
  return docs.map((d) => d.id)
}

/**
 * The people, parent links and partnerships an import or a Tell the wiki
 * submission created (their `origin`, kept through later edits), removed.
 */
export async function removeByOrigin(payload: Payload, changeSet: string, t: LibTranslator) {
  const where = { origin: { equals: changeSet } }
  const people = await payload.find({
    collection: 'people',
    where,
    pagination: false,
    depth: 0,
    select: { origin: true },
    overrideAccess: true,
  })
  // Check everything first, so a refused undo changes nothing.
  await refuseIfReferenced(payload, changeSet, people.docs.map((p) => p.id), t)
  await payload.delete({ collection: 'parent-links', where, overrideAccess: true })
  await payload.delete({ collection: 'partnerships', where, overrideAccess: true })
  const result = await payload.delete({ collection: 'people', where, overrideAccess: true })
  if (result.errors.length) {
    throw new Error(t('import.couldNotRemove', { errors: result.errors.map((e) => e.message).join('; ') }))
  }
  return result.docs.length
}

export interface PastImport {
  changeSet: string
  createdAt: string
  source?: string
  people: number
  updated: number
  /** Where it stands (IMPORT in ./status.ts): still running, stopped part-way, done, or half undone. */
  state: ImportState
  /** Stopped part-way (a failed step, a closed tab) or half undone: Undo removes what it wrote. */
  unfinished?: boolean
}

/** Recent imports, newest first, for the admin screen. */
export async function recentImports(payload: Payload): Promise<PastImport[]> {
  const records = await payload.find({
    collection: 'imports',
    pagination: false,
    depth: 0,
    sort: '-createdAt',
    overrideAccess: true,
  })
  const imports: PastImport[] = records.docs.map((r) => ({
    changeSet: r.changeSet,
    createdAt: r.createdAt,
    source: r.source ?? undefined,
    people: createdOf(r).people.length,
    updated: changedOf(r).filter((c) => Object.keys(c.after).length).length,
    state: importState(r),
    unfinished: ['stopped', 'undoing'].includes(importState(r)),
  }))
  const known = new Set(imports.map((i) => i.changeSet))

  // Imports from before there were records: grouped by what created their people.
  const people = await payload.find({
    collection: 'people',
    where: { origin: { like: IMPORT_PREFIX } },
    pagination: false,
    depth: 0,
    sort: '-createdAt',
    select: { origin: true, createdAt: true },
    overrideAccess: true,
  })
  const legacy = new Map<string, PastImport>()
  for (const p of people.docs) {
    const key = p.origin!
    if (!key.startsWith(IMPORT_PREFIX)) continue
    if (known.has(key)) continue
    const entry = legacy.get(key) ?? { changeSet: key, createdAt: p.createdAt, people: 0, updated: 0, state: 'done' as const }
    entry.people++
    legacy.set(key, entry)
  }
  return [...imports, ...legacy.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Fields every importable person has, for loading the wiki's side. */
export const PERSON_SELECT = {
  ...Object.fromEntries(IMPORT_FIELDS.map((f) => [f, true])),
  slug: true,
  importSource: true,
  importKey: true,
  importedValues: true,
  _status: true,
} as Record<string, true>
