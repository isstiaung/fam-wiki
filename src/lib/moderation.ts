import type { CollectionSlug, Payload, Where } from 'payload'

import { chunks } from '@/lib/chunks'
import type { LibTranslator } from '@/lib/translator'
import type { User } from '@/payload-types'

/** Collections where every change waits for an admin (docs/spec.md §4). */
export const MODERATED = ['people', 'parent-links', 'partnerships', 'articles', 'entries'] as const
export type ModeratedSlug = (typeof MODERATED)[number]

export const isModerated = (slug: string): slug is ModeratedSlug =>
  (MODERATED as readonly string[]).includes(slug)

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
  const { docs } = await payload.findVersions({
    collection,
    where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
    limit: 1,
    depth: 1,
    overrideAccess: true,
  })
  const version = docs[0]?.version as { _status?: string; submittedBy?: number | User | null } | undefined
  if (!version || version._status !== 'draft') return undefined
  const author = version.submittedBy
  const authorId = typeof author === 'object' && author ? author.id : author
  if (authorId === user.id) return undefined
  return { name: (typeof author === 'object' && author?.name) || '' }
}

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
  if (seen) {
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
  await payload.update({
    collection: collection as CollectionSlug,
    id,
    data: { ...contentOf(draft), _status: 'published' },
    depth: 0,
    overrideAccess: true,
  } as Parameters<Payload['update']>[0])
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
/**
 * Marks the version saved when rejecting an edit to a live record (only that
 * version, never the record): it just puts the published content back, so
 * history and recent changes skip it.
 */
export const RESTORED = 'restored'

/** Where-clause for versions that aren't such restores (null change sets included). */
export const notRestored: Where = {
  or: [{ 'version.changeSet': { not_equals: RESTORED } }, { 'version.changeSet': { exists: false } }],
}

export async function rejectDraft(payload: Payload, collection: ModeratedSlug, id: string) {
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
    const { docs } = await payload.findVersions({
      collection,
      where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    const restore = docs[0]
    if (restore) {
      await payload.db.updateVersion({
        collection,
        id: restore.id,
        versionData: { ...restore, version: { ...(restore.version as object), changeSet: RESTORED } } as never,
      })
    }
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
  try {
    for (const c of changes.sort((a, b) => order(a) - order(b))) {
      await publishDraft(payload, c.collection, c.id)
      if (c.isNew) publishedNew.push(c)
    }
  } catch (error) {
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

/** Reject everything in a change set, links before the people they point at. */
export async function rejectChangeSet(payload: Payload, changeSet: string) {
  const changes = (await pendingChanges(payload)).filter((c) => c.changeSet === changeSet)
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

/** Accounts saying "this is me" about someone in the tree. */
export async function pendingClaims(payload: Payload): Promise<PendingClaim[]> {
  const users = await payload.find({
    collection: 'users',
    where: { requestedPerson: { exists: true } },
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

/** Approve or reject a claim. Approving links the account to the person. */
export async function decideClaim(payload: Payload, userId: string, approve: boolean, t: LibTranslator) {
  const user = await payload.findByID({ collection: 'users', id: userId, depth: 0, overrideAccess: true })
  const requested = user.requestedPerson
  if (approve && requested) {
    // Two people may have claimed the same person; only one account can be them.
    const taken = await payload.count({
      collection: 'users',
      where: { and: [{ person: { equals: requested } }, { id: { not_equals: userId } }] },
      overrideAccess: true,
    })
    if (taken.totalDocs) throw new Error(t('moderation.accountAlreadyLinked'))
  }
  await payload.update({
    collection: 'users',
    id: userId,
    data: approve && requested ? { person: requested as number, requestedPerson: null } : { requestedPerson: null },
    overrideAccess: true,
  })
}
