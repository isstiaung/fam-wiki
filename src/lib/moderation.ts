import type { CollectionSlug, Payload, Where } from 'payload'

import { isActive } from '@/access'
import { linkClaimedPerson } from '@/lib/accounts'
import { MERGED, RESTORED } from '@/lib/changeSets'
import { chunks, MAX_IN } from '@/lib/chunks'
import { defineMachine } from '@/lib/stateMachine'
import type { LibTranslator } from '@/lib/translator'
import type { User } from '@/payload-types'

/** Collections where every change waits for an admin (docs/spec.md §4). */
export const MODERATED = ['people', 'parent-links', 'partnerships', 'articles', 'entries'] as const
export type ModeratedSlug = (typeof MODERATED)[number]

export const isModerated = (slug: string): slug is ModeratedSlug =>
  (MODERATED as readonly string[]).includes(slug)

/**
 * A moderated record's review state, from its row and its latest version
 * (Payload drafts: the row holds the live version, the versions table every
 * save, the newest marked `latest`):
 *
 *   none ──submitNew──▶ draft ──publish──▶ published ──submitEdit──▶ pendingEdit
 *     ▲──rejectNew (deleted)──┘                ▲  ▲────── publish ──────────┘ │
 *                                              └────── rejectEdit (live copy saved again) ┘
 *
 * An admin's own change from the wiki's forms goes straight to published
 * unless heldForReview. publishChangeSet is all or nothing: if one change in
 * a set is refused, the new records it published go back to draft and the
 * edits it published get their live version back with the edit waiting again.
 *
 * "Pending" means one thing everywhere: the latest version is a draft (a new
 * record not yet published, or an edit waiting on a live one). Ask it with
 * isPending (a document loaded with `draft: true`) or pendingRecordIds (by
 * id, in bulk). "Held" means an admin's edit can't go live because someone
 * else's change is waiting: heldForReview. Publishing and rejecting take the
 * `seen` stamp of what the admin looked at and refuse if it changed since.
 */
export const REVIEW = defineMachine({
  name: 'review',
  states: ['none', 'draft', 'published', 'pendingEdit'],
  events: {
    submitNew: { from: ['none'], to: 'draft', by: ['member', 'admin'] },
    submitEdit: { from: ['published', 'pendingEdit'], to: 'pendingEdit', by: ['member', 'admin'] },
    publish: { from: ['draft', 'pendingEdit'], to: 'published', by: ['admin'] },
    rejectNew: { from: ['draft'], to: 'none', by: ['admin'] },
    rejectEdit: { from: ['pendingEdit'], to: 'published', by: ['admin'] },
  },
})

/** Whether this document, loaded with `draft: true` (its latest version), is waiting for review. */
export const isPending = (doc: { _status?: string | null }) => doc._status !== 'published'

/** Versions that are a record's latest and a draft: its change waiting for review. */
export const LATEST_DRAFT: Where[] = [{ latest: { equals: true } }, { 'version._status': { equals: 'draft' } }]

/** Which of these records have a change waiting for review (their latest version is a draft). */
export async function pendingRecordIds(payload: Payload, collection: ModeratedSlug, ids: (string | number)[]): Promise<Set<number>> {
  const pending = new Set<number>()
  // `parent` is a relationship, bound twice.
  for (const part of chunks(ids, MAX_IN / 2)) {
    const { docs } = await payload.findVersions({
      collection,
      where: { and: [{ parent: { in: part } }, ...LATEST_DRAFT] },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
    for (const v of docs) pending.add(Number(typeof v.parent === 'object' && v.parent ? (v.parent as { id: number }).id : v.parent))
  }
  return pending
}

const LABELS = {
  people: 'person',
  'parent-links': 'parentLink',
  partnerships: 'partnership',
  articles: 'article',
  entries: 'entry',
} as const satisfies Record<ModeratedSlug, string>

/** "Person", "Parent link"…: what kind of record a change is to. */
export const collectionLabel = (collection: ModeratedSlug, t: LibTranslator) =>
  t(`moderation.collection.${LABELS[collection]}`)

/** A change's title, or "Untitled" when the record has nothing to call it by. */
export const changeTitle = (change: PendingChange, t: LibTranslator) => change.title ?? t('moderation.untitled')

export interface PendingChange {
  collection: ModeratedSlug
  id: string
  /** Missing when the record has nothing to call it by (see changeTitle). */
  title?: string
  /** True when nothing has been published yet; false for an edit to a live record. */
  isNew: boolean
  submittedBy?: { id: string; name: string }
  /** Drafts submitted together share a change set and are reviewed together. */
  changeSet?: string
  /** A photo (an entry of type photo), which reviewers look at on the tagging screen. */
  photo?: boolean
  updatedAt: string
}

type Doc = Record<string, unknown>

const titleOf = (doc: Doc) => {
  const title = doc.label ?? doc.title ?? doc.displayName ?? doc.givenName ?? doc.id
  return title == null ? undefined : String(title)
}

/** Strips the fields Payload manages itself before re-saving a document. */
function contentOf(doc: Doc): Doc {
  const { id: _id, createdAt: _c, updatedAt: _u, _status: _s, ...data } = doc
  return data
}

/**
 * Someone else's change to this record that's still waiting for review, if
 * any. Members can't see unreviewed edits, so they can't build on one either
 * (it would also go out under their name): they wait until it's reviewed.
 * Admins see and edit the latest version, so this is always empty for them.
 */
export async function pendingEditByOther(
  payload: Payload,
  collection: ModeratedSlug,
  id: string | number | undefined,
  user: User,
): Promise<{ name: string } | undefined> {
  if (id === undefined || user.role === 'admin') return undefined
  const draft = await waitingDraft(payload, collection, id)
  if (!draft || draft.authorId === user.id) return undefined
  return { name: draft.name }
}

/** The change to this record waiting for review, if its latest version is a draft. */
async function waitingDraft(payload: Payload, collection: ModeratedSlug, id: string | number) {
  const { docs } = await payload.findVersions({
    collection,
    where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
    limit: 1,
    depth: 1,
    overrideAccess: true,
  })
  const version = docs[0]?.version as
    | { _status?: string; submittedBy?: number | User | null; changeSet?: string | null }
    | undefined
  if (!version || version._status !== 'draft') return undefined
  const author = version.submittedBy
  return {
    authorId: typeof author === 'object' && author ? author.id : (author ?? undefined),
    name: (typeof author === 'object' && author?.name) || '',
    changeSet: version.changeSet ?? undefined,
  }
}

/**
 * Why an admin's edit to this record can't go live straight away: a change
 * to it is already waiting for review. The edit forms start from the latest
 * version, so publishing would put that unreviewed change live along with the
 * admin's, under the admin's name. The admin's own standalone draft is the
 * exception: it's theirs, and it's what their form started from. Their draft
 * inside a change set isn't, as publishing it alone would split the set,
 * unless `ownSets` (a photo in the admin's own upload batch, which they
 * publish photo by photo as they tag).
 */
export async function heldForReview(
  payload: Payload,
  collection: ModeratedSlug,
  id: string | number | undefined,
  user: User,
  { ownSets = false }: { ownSets?: boolean } = {},
): Promise<{ name: string } | undefined> {
  if (id === undefined) return undefined
  const draft = await waitingDraft(payload, collection, id)
  if (!draft || (draft.authorId === user.id && (ownSets || !draft.changeSet))) return undefined
  return { name: draft.authorId === user.id ? user.name || '' : draft.name }
}

/**
 * Whether a change from the wiki's own forms goes live straight away. Admins
 * approve their own changes (docs/spec.md §1), so theirs do unless they ask
 * for review, e.g. so another admin can check it first. Members' never do.
 */
export const publishesNow = (user: Pick<User, 'role'>, askedForReview: boolean) =>
  user.role === 'admin' && !askedForReview

/**
 * Save a member's change as a draft. A new record is created as a draft; an
 * edit to a published record saves a new draft version and leaves the live
 * version untouched. Never call update without `draft: true` for members —
 * that would unpublish the live document.
 *
 * Callers must have authorised the user and whitelisted `data`: collection
 * access is admin-only, so this runs with overrideAccess.
 */
export async function saveDraft<T extends ModeratedSlug>(
  payload: Payload,
  collection: T,
  user: User,
  data: Doc,
  id?: string | number,
  changeSet?: string,
) {
  const args = {
    collection,
    // Always set: on update Payload would otherwise carry over the stored
    // change set, grouping this edit with an old import or proposal.
    data: { ...data, changeSet: changeSet ?? null, _status: 'draft' },
    draft: true,
    user,
    overrideAccess: true,
    depth: 0,
  } as const
  return id === undefined
    ? payload.create(args as Parameters<Payload['create']>[0])
    : payload.update({ ...args, id } as Parameters<Payload['update']>[0])
}

/**
 * Save an admin's change as the live version straight away, credited to the
 * admin: `submittedBy` only follows the signed-in user on drafts, so an edit
 * would otherwise keep the previous author. Check heldForReview first, as
 * this would bury a waiting draft. Like saveDraft, callers authorise the user
 * and whitelist `data`.
 */
export async function savePublished<T extends ModeratedSlug>(
  payload: Payload,
  collection: T,
  user: User,
  data: Doc,
  id?: string | number,
  changeSet?: string,
) {
  const args = {
    collection,
    data: { ...data, submittedBy: user.id, changeSet: changeSet ?? null, _status: 'published' },
    user,
    overrideAccess: true,
    depth: 0,
  } as const
  return id === undefined
    ? payload.create(args as Parameters<Payload['create']>[0])
    : payload.update({ ...args, id } as Parameters<Payload['update']>[0])
}

/**
 * How a change from the wiki's forms was saved: live (an admin's), sent to
 * the queue at the admin's request, held because a change to the record was
 * already waiting (heldForReview), or a member's draft.
 */
export type SavedAs = 'published' | 'review' | 'held' | 'draft'

/**
 * Save a change to one record from the wiki's forms. A member's is always a
 * draft (exactly as saveDraft). An admin's goes live, unless they asked for
 * review or a change to the record is already waiting, in which case it's a
 * draft too and the review queue decides both together.
 */
export async function saveChange<T extends ModeratedSlug>(
  payload: Payload,
  collection: T,
  user: User,
  data: Doc,
  { id, review = false }: { id?: string | number; review?: boolean } = {},
): Promise<SavedAs> {
  if (user.role !== 'admin') {
    await saveDraft(payload, collection, user, data, id)
    return 'draft'
  }
  const held = !review && (await heldForReview(payload, collection, id, user))
  if (!publishesNow(user, review) || held) {
    await saveDraft(payload, collection, user, data, id)
    return held ? 'held' : 'review'
  }
  await savePublished(payload, collection, user, data, id)
  return 'published'
}

/**
 * New records saved as one change (a new person and their links) under one
 * change set: drafts reviewed together, or, when `live`, published records
 * that go live together or not at all. If a live save fails (e.g. a link that
 * would make someone their own ancestor), the records it already created are
 * deleted again, newest first so links go before the people they point at.
 */
export function changeSetWriter(payload: Payload, user: User, { live, changeSet }: { live: boolean; changeSet: string }) {
  const created: { collection: ModeratedSlug; id: string | number }[] = []
  return {
    async save(collection: ModeratedSlug, data: Doc): Promise<number> {
      const doc = live
        ? await savePublished(payload, collection, user, data, undefined, changeSet)
        : await saveDraft(payload, collection, user, data, undefined, changeSet)
      created.push({ collection, id: doc.id })
      return doc.id as number
    },
    /** Runs the saves; if they fail part-way, removes what a live run created and rethrows. */
    async run<R>(saves: () => Promise<R>): Promise<R> {
      try {
        return await saves()
      } catch (error) {
        if (live) {
          for (const c of created.splice(0).reverse()) {
            await payload
              .delete({ collection: c.collection, id: c.id, overrideAccess: true })
              .catch((e) => payload.logger.error({ err: e, change: c }, 'Could not undo a live save'))
          }
        }
        throw error
      }
    },
  }
}

/** Latest drafts across moderated collections, oldest first. */
export async function pendingChanges(
  payload: Payload,
  { submittedBy }: { submittedBy?: string | number } = {},
): Promise<PendingChange[]> {
  const results = await Promise.all(
    MODERATED.map(async (collection) => {
      const versions = await payload.findVersions({
        collection,
        where: {
          and: [
            { latest: { equals: true } },
            { 'version._status': { equals: 'draft' } },
            ...(submittedBy ? [{ 'version.submittedBy': { equals: submittedBy } }] : []),
          ],
        },
        sort: 'updatedAt',
        pagination: false,
        depth: 1,
        overrideAccess: true,
      })
      if (!versions.docs.length) return []

      const status = new Map<string, unknown>()
      for (const part of chunks(versions.docs.map((v) => v.parent as string | number))) {
        const parents = await payload.find({
          collection,
          where: { id: { in: part } },
          pagination: false,
          depth: 0,
          overrideAccess: true,
          select: { _status: true } as never,
        })
        for (const d of parents.docs as unknown as Doc[]) status.set(String(d.id), d._status)
      }

      return versions.docs.map((v): PendingChange => {
        const version = v.version as unknown as Doc
        const author = version.submittedBy as User | undefined
        return {
          collection,
          id: String(typeof v.parent === 'object' ? (v.parent as Doc).id : v.parent),
          title: titleOf(version),
          isNew: status.get(String(v.parent)) !== 'published',
          submittedBy:
            author && typeof author === 'object'
              ? { id: String(author.id), name: author.name || author.email }
              : undefined,
          changeSet: (version.changeSet as string | null | undefined) ?? undefined,
          photo: collection === 'entries' && version.type === 'photo',
          updatedAt: String(v.updatedAt),
        }
      })
    }),
  )
  return results.flat().sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
}

/** Publish the latest draft of a record. Runs full validation. */
/** The change was edited again after the admin looked at it. */
export class ChangedSinceReview extends Error {}

/**
 * Publish the latest draft. `seen` is the draft's updatedAt when the admin
 * reviewed it: if someone has edited it since, nothing is published, so an
 * unseen edit can't go live on the back of an approval.
 */
export async function publishDraft(payload: Payload, collection: ModeratedSlug, id: string, seen?: string) {
  const draft = (await payload.findByID({
    collection,
    id,
    draft: true,
    depth: 0,
    overrideAccess: true,
  })) as unknown as Doc
  await checkSeen(payload, collection, id, seen)
  await payload.update({
    collection: collection as CollectionSlug,
    id,
    data: { ...contentOf(draft), _status: 'published' },
    depth: 0,
    overrideAccess: true,
  } as Parameters<Payload['update']>[0])
}

/** Refuse (ChangedSinceReview) if the change was edited after the admin looked at it (`seen`, its updatedAt then). */
async function checkSeen(payload: Payload, collection: ModeratedSlug, id: string, seen?: string) {
  if (!seen) return
  // The queue shows each change's latest version; compare against the same.
  const { docs } = await payload.findVersions({
    collection,
    where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  if (String(docs[0]?.updatedAt) !== seen) throw new ChangedSinceReview()
}

/** Whether this record has ever been published (it may be unpublished now). */
async function everPublished(payload: Payload, collection: ModeratedSlug, id: string) {
  const versions = await payload.findVersions({
    collection,
    where: { and: [{ parent: { equals: id } }, { 'version._status': { equals: 'published' } }] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  return versions.totalDocs > 0
}

/**
 * Throw away a pending change. A record that was never published is deleted;
 * for an edit, the live version is saved again as the latest version, which
 * discards the draft while keeping it in the version history. A record an
 * admin has since unpublished is left unpublished, not deleted.
 */
export { MERGED, RESTORED }

/** Where-clause for versions that aren't such restores (null change sets included). */
export const notRestored: Where = {
  or: [{ 'version.changeSet': { not_equals: RESTORED } }, { 'version.changeSet': { exists: false } }],
}

export const notMerged: Where = {
  or: [{ 'version.changeSet': { not_equals: MERGED } }, { 'version.changeSet': { exists: false } }],
}

/** Tag only the latest version of a record (never the record itself) with a marker. */
export async function markLatestVersion(payload: Payload, collection: ModeratedSlug, id: string | number, marker: string) {
  const { docs } = await payload.findVersions({
    collection,
    where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  const latest = docs[0]
  if (!latest) return
  await payload.db.updateVersion({
    collection,
    id: latest.id,
    versionData: { ...latest, version: { ...(latest.version as object), changeSet: marker } } as never,
  })
}

export async function rejectDraft(payload: Payload, collection: ModeratedSlug, id: string, seen?: string) {
  // Like publishing: an edit made after the admin looked isn't thrown away unseen.
  await checkSeen(payload, collection, id, seen)
  const live = (await payload.findByID({
    collection,
    id,
    depth: 0,
    overrideAccess: true,
  })) as unknown as Doc
  if (live._status === 'published') {
    await payload.update({
      collection: collection as CollectionSlug,
      id,
      data: { ...contentOf(live), _status: 'published' },
      depth: 0,
      overrideAccess: true,
    } as Parameters<Payload['update']>[0])
    // Mark only the version this saved, so history and recent changes skip
    // it; the record itself keeps its change set (e.g. the import it came from).
    await markLatestVersion(payload, collection, id, RESTORED)
  } else if (await everPublished(payload, collection, id)) {
    // Unpublished by an admin after this edit was submitted: drop the edit by
    // restoring the most recent published version, still unpublished.
    const [latest] = (
      await payload.findVersions({
        collection,
        where: { and: [{ parent: { equals: id } }, { 'version._status': { equals: 'published' } }] },
        sort: '-updatedAt',
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
    ).docs
    await payload.update({
      collection: collection as CollectionSlug,
      id,
      data: { ...contentOf(latest.version as unknown as Doc), _status: 'draft' },
      depth: 0,
      overrideAccess: true,
    } as Parameters<Payload['update']>[0])
  } else {
    await payload.delete({ collection, id, overrideAccess: true })
  }
}

/** Pending changes grouped by change set; ungrouped changes stand alone. */
export function groupChanges(changes: PendingChange[]): PendingChange[][] {
  const groups = new Map<string, PendingChange[]>()
  for (const c of changes) {
    const key = c.changeSet ?? `${c.collection}:${c.id}`
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  return [...groups.values()]
}

/**
 * Publish everything in a change set: people before the links that point at
 * them, links before content. If one fails (e.g. a link that would make
 * someone their own ancestor), the new records already published by this run
 * go back to draft, so the tree isn't left with half a family.
 */
/** What an admin saw of a change set: how many changes, and the newest edit. */
export const changeSetStamp = (changes: Pick<PendingChange, 'updatedAt'>[]) =>
  `${changes.length}@${changes.map((c) => c.updatedAt).sort().at(-1) ?? ''}`

export async function publishChangeSet(payload: Payload, changeSet: string, seen?: string) {
  const changes = (await pendingChanges(payload)).filter((c) => c.changeSet === changeSet)
  if (seen && changeSetStamp(changes) !== seen) throw new ChangedSinceReview()
  const order = (c: PendingChange) => MODERATED.indexOf(c.collection)
  const publishedNew: PendingChange[] = []
  // Edits published by this run, with the live and draft content from before, to put both back.
  const publishedEdits: { change: PendingChange; live: Doc; draft: Doc }[] = []
  try {
    for (const c of changes.sort((a, b) => order(a) - order(b))) {
      const before = c.isNew
        ? undefined
        : {
            live: contentOf((await payload.findByID({ collection: c.collection, id: c.id, depth: 0, overrideAccess: true })) as unknown as Doc),
            draft: contentOf((await payload.findByID({ collection: c.collection, id: c.id, draft: true, depth: 0, overrideAccess: true })) as unknown as Doc),
          }
      await publishDraft(payload, c.collection, c.id)
      if (before) publishedEdits.push({ change: c, ...before })
      else publishedNew.push(c)
    }
  } catch (error) {
    // Edits: the live content goes back (that version marked as a restore, so history skips it),
    // and the edit is saved again on top as the waiting draft.
    for (const { change: c, live, draft } of publishedEdits.reverse()) {
      try {
        await payload.update({ collection: c.collection, id: c.id, data: { ...live, _status: 'published' }, depth: 0, overrideAccess: true } as Parameters<Payload['update']>[0])
        await markLatestVersion(payload, c.collection, c.id, RESTORED)
        await payload.update({ collection: c.collection, id: c.id, data: { ...draft, _status: 'draft' }, draft: true, depth: 0, overrideAccess: true } as Parameters<Payload['update']>[0])
      } catch (e) {
        payload.logger.error({ err: e, change: c }, 'Could not roll back a publish')
      }
    }
    for (const c of publishedNew.reverse()) {
      await payload
        .update({
          collection: c.collection as CollectionSlug,
          id: c.id,
          data: { _status: 'draft' },
          overrideAccess: true,
        } as Parameters<Payload['update']>[0])
        .catch((e) => payload.logger.error({ err: e, change: c }, 'Could not roll back a publish'))
    }
    throw error
  }
  return changes.length
}

/** Reject everything in a change set, links before the people they point at; refused if it changed since the admin looked (`seen`). */
export async function rejectChangeSet(payload: Payload, changeSet: string, seen?: string) {
  const changes = (await pendingChanges(payload)).filter((c) => c.changeSet === changeSet)
  if (seen && changeSetStamp(changes) !== seen) throw new ChangedSinceReview()
  const order = (c: PendingChange) => MODERATED.indexOf(c.collection)
  for (const c of changes.sort((a, b) => order(b) - order(a))) {
    await rejectDraft(payload, c.collection, c.id)
  }
  return changes.length
}

export interface PendingClaim {
  userId: string
  userName: string
  personId: string
  personName: string
}

/**
 * Active accounts saying "this is me" about someone in the tree (CLAIM in
 * src/lib/accounts.ts). A pending account (an access request, or someone an
 * admin removed) can't be linked, so its claim isn't offered.
 */
export async function pendingClaims(payload: Payload): Promise<PendingClaim[]> {
  const users = await payload.find({
    collection: 'users',
    where: {
      and: [
        { requestedPerson: { exists: true } },
        // Not pending; an old account with no status counts as active (see isActive).
        { or: [{ status: { not_equals: 'pending' } }, { status: { exists: false } }] },
      ],
    },
    pagination: false,
    depth: 1,
    overrideAccess: true,
  })
  return users.docs.flatMap((u) => {
    const person = u.requestedPerson
    if (!person || typeof person !== 'object') return []
    return [
      {
        userId: String(u.id),
        userName: u.name || u.email,
        personId: String(person.id),
        personName: person.displayName ?? '?',
      },
    ]
  })
}

/**
 * Approve or reject a claim. Approving links the account to the person, in
 * one conditional write (linkClaimedPerson): only an active account, only while
 * it still claims that person, and only if no other account is them, so two
 * approvals racing for one person link just one.
 */
export async function decideClaim(payload: Payload, userId: string, approve: boolean, t: LibTranslator) {
  const user = await payload.findByID({ collection: 'users', id: userId, depth: 0, overrideAccess: true })
  const requested = user.requestedPerson
  if (approve && requested) {
    if (!isActive(user)) throw new Error(t('moderation.claimFromPending'))
    const personId = typeof requested === 'object' ? requested.id : requested
    if (await linkClaimedPerson(payload, userId, personId)) return
    // Two people may have claimed the same person; only one account can be them.
    throw new Error(t('moderation.accountAlreadyLinked'))
  }
  await payload.update({ collection: 'users', id: userId, data: { requestedPerson: null }, overrideAccess: true })
}
