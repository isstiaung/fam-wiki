import { randomBytes } from 'node:crypto'
import type { Payload, Where } from 'payload'

import { photoBatch } from '@/lib/changeSets'
import { chunks } from '@/lib/chunks'
import { parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { toFuzzyDate, type PersonSummary } from '@/lib/family/load'
import type { FuzzyDate } from '@/lib/family/types'
import { heldForReview, isPending, pendingRecordIds, publishDraft, saveDraft } from '@/lib/moderation'
import type { Entry, Media, User } from '@/payload-types'

// Tagged photos are entries of type `photo`: one picture each, the people in
// it (`subjects`), a caption (`body`), a fuzzy date (`occurredOn`) and a
// `place`. Being entries, they get drafts, the review queue, change sets and
// the rule that files stay private until published, with no new access path:
// readMedia already opens files used by published entries, and the nightly
// cleanup already keeps files that entries (or their drafts) use.

/** Long edge of the thumbnail the uploader makes in the browser. */
export const THUMB_EDGE = 480
/** A 480 px JPEG is 20–60 KB; anything much bigger isn't one of ours. */
export const THUMB_MAX_BYTES = 400 * 1024
export const PHOTOS_PER_PAGE = 48

type Bucket = Pick<R2Bucket, 'put'>

export interface PhotoViewer {
  user: Pick<User, 'id'>
  role: 'admin' | 'member'
}

type PhotoDoc = Pick<Entry, 'id' | '_status' | 'submittedBy' | 'type'>

const idOf = (ref: unknown): string | undefined =>
  ref == null ? undefined : String(typeof ref === 'object' ? (ref as { id: unknown }).id : ref)

export const isJpeg = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

/**
 * The thumbnail's file name. Random, so it can't collide with another file
 * someone uploads later (they share a folder in R2 and a files URL).
 */
export function thumbnailName(filename: string, random = randomBytes(4).toString('hex')) {
  const base = filename.replace(/\.[^.]+$/, '') || 'photo'
  return `${base}-thumb-${random}.jpg`
}

/** The change set for one sitting of uploads (see photoBatch in src/lib/changeSets.ts). */
export const photoChangeSet = photoBatch

/** Published photos, plus the viewer's own that are waiting for review. */
export function visiblePhotos(viewer: PhotoViewer): Where {
  return {
    and: [
      { type: { equals: 'photo' } },
      {
        or: [
          { _status: { equals: 'published' } },
          { and: [{ _status: { equals: 'draft' } }, { submittedBy: { equals: viewer.user.id } }] },
        ],
      },
    ],
  }
}

const mine = (viewer: PhotoViewer, doc: PhotoDoc) => idOf(doc.submittedBy) === String(viewer.user.id)

/** Everyone sees published photos; a draft only its uploader and admins. */
export function canSeePhoto(viewer: PhotoViewer, doc: PhotoDoc | null | undefined): doc is PhotoDoc {
  if (!doc || doc.type !== 'photo') return false
  return doc._status === 'published' || viewer.role === 'admin' || mine(viewer, doc)
}

/**
 * Throwing a photo away is for admins, or for its uploader while it has never
 * gone live (a published photo leaves through the review queue like anything else).
 */
export function canDeletePhoto(viewer: PhotoViewer, doc: PhotoDoc, everPublished: boolean) {
  if (viewer.role === 'admin') return doc.type === 'photo'
  return doc.type === 'photo' && doc._status !== 'published' && !everPublished && mine(viewer, doc)
}

export interface PhotoTags {
  people: string[]
  caption: string
  occurredOn: FuzzyDate | null
  place: string
}

/** What the tagging screen sends, checked and trimmed. People are checked against the tree separately. */
export function readPhotoTags(raw: {
  people?: unknown
  caption?: unknown
  date?: unknown
  circa?: unknown
  place?: unknown
}): PhotoTags | 'invalidDate' {
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const people = Array.isArray(raw.people)
    ? [...new Set(raw.people.map(String).filter((v) => /^\d+$/.test(v)))].slice(0, 100)
    : []
  const occurredOn = parseFuzzyDateInput(text(raw.date, 40), raw.circa === true)
  if (occurredOn === 'invalid') return 'invalidDate'
  return { people, caption: text(raw.caption, 5_000), occurredOn, place: text(raw.place, 200) }
}

/** The fuzzy date as someone would type it back in: "1968-04", "1960s". */
export function dateInputValue(date: FuzzyDate | null): string {
  if (!date) return ''
  return date.precision === 'decade' ? `${date.value.slice(0, 4)}s` : date.value
}

/**
 * Store the browser-made thumbnail next to the photo and record it as the
 * photo's `thumbnail` size. Only for photos without one, and only JPEGs.
 */
export async function storeThumbnail(
  payload: Payload,
  bucket: Bucket,
  media: Pick<Media, 'id' | 'filename' | '_objectKey' | 'sizes'>,
  bytes: Uint8Array,
  size: { width?: number; height?: number },
) {
  if (!media.filename || media.sizes?.thumbnail?.filename) return false
  if (!bytes.length || bytes.length > THUMB_MAX_BYTES || !isJpeg(bytes)) return false
  const filename = thumbnailName(media.filename)
  // Where @payloadcms/storage-r2 looks for this item's files: the folder a
  // direct upload went into, otherwise the top of the bucket (no prefix is set).
  const folder = media._objectKey
  await bucket.put(folder ? `${folder}/${filename}` : filename, new Blob([bytes as BlobPart]), {
    httpMetadata: { contentType: 'image/jpeg' },
  })
  const dimension = (n?: number) => (Number.isFinite(n) && n! > 0 && n! < 10_000 ? Math.round(n!) : null)
  await payload.update({
    collection: 'media',
    id: media.id,
    data: {
      sizes: {
        thumbnail: {
          filename,
          mimeType: 'image/jpeg',
          filesize: bytes.length,
          width: dimension(size.width),
          height: dimension(size.height),
        },
      },
    },
    depth: 0,
    overrideAccess: true,
  })
  return true
}

/** A new photo, as a draft in the uploader's batch, until someone tags it. */
export async function createPhoto(payload: Payload, user: User, mediaId: number, changeSet?: string) {
  const doc = await saveDraft(payload, 'entries', user, { type: 'photo', media: [mediaId] }, undefined, changeSet)
  return doc.id as number
}

/** Whether a record's latest version is a draft waiting for review (see pendingRecordIds). */
export async function hasPendingDraft(payload: Payload, collection: 'entries' | 'people', id: string | number) {
  return (await pendingRecordIds(payload, collection, [id])).size > 0
}

/** Whether a record has ever been published (it may be a draft again now). */
export async function wasEverPublished(payload: Payload, collection: 'entries' | 'people', id: string | number) {
  const { totalDocs } = await payload.countVersions({
    collection,
    where: { and: [{ parent: { equals: id } }, { 'version._status': { equals: 'published' } }] },
  })
  return totalDocs > 0
}

/** Which of these photos have ever been published. */
export async function everPublishedIds(payload: Payload, ids: number[]): Promise<Set<number>> {
  const found = new Set<number>()
  // D1 takes at most 100 bound parameters a query, so long id lists go in chunks.
  for (const part of chunks(ids)) {
    const { docs } = await payload.findVersions({
      collection: 'entries',
      where: { and: [{ parent: { in: part } }, { 'version._status': { equals: 'published' } }] },
      pagination: false,
      depth: 0,
      select: { parent: true } as never,
    })
    for (const v of docs) found.add(Number(idOf(v.parent)))
  }
  return found
}

/**
 * The version of a photo this viewer works on: admins the latest (so they
 * review and publish any pending edit along with their own), members their
 * own pending draft if they have one, otherwise the published photo.
 */
export async function photoForViewer(payload: Payload, viewer: PhotoViewer, id: string | number) {
  const latest = (await payload.findByID({ collection: 'entries', id, draft: true, depth: 1, disableErrors: true })) as Entry | null
  if (!latest || latest.type !== 'photo') return null
  if (viewer.role === 'admin' || mine(viewer, latest)) return latest
  const live = (await payload.findByID({ collection: 'entries', id, depth: 1, disableErrors: true })) as Entry | null
  return live && canSeePhoto(viewer, live) ? live : null
}

/**
 * Save the tags. Admins' changes go live straight away; members' are drafts
 * for review. A photo still in its upload batch stays in that change set so
 * the batch is reviewed together; an edit to a live photo stands alone.
 *
 * An admin's save is also how a member's new photo is reviewed: the queue
 * links to the tagging screen, and saving there publishes the photo they are
 * looking at, still as its uploader's (the save sends no `submittedBy`, and
 * a published save keeps the stored one). Only a pending edit to a photo
 * that is already live is held instead (heldForReview): the admin's tags
 * join it as a draft, so the live photo doesn't change unreviewed.
 */
export async function savePhoto(payload: Payload, viewer: PhotoViewer & { user: User }, doc: Entry, tags: PhotoTags) {
  const data = {
    subjects: tags.people.map(Number),
    body: tags.caption || null,
    occurredOn: tags.occurredOn ?? { value: null, precision: null, circa: null },
    place: tags.place || null,
  }
  const live = await wasEverPublished(payload, 'entries', doc.id)
  const held = live && (await heldForReview(payload, 'entries', doc.id, viewer.user, { ownSets: true }))
  if (viewer.role === 'admin' && !held) {
    return payload.update({
      collection: 'entries',
      id: doc.id,
      data: { ...data, _status: 'published' },
      depth: 0,
      user: viewer.user,
      overrideAccess: true,
    })
  }
  return saveDraft(payload, 'entries', viewer.user, data, doc.id, live ? undefined : (doc.changeSet ?? undefined))
}

/**
 * Make a photo someone's profile photo. Admins change it straight away unless
 * the person has an edit waiting for review (publishing now would publish that
 * too), in which case it joins that draft; members always propose it.
 */
export async function setProfilePhoto(
  payload: Payload,
  viewer: PhotoViewer & { user: User },
  personId: string,
  mediaId: number,
): Promise<'published' | 'pending'> {
  if (viewer.role === 'admin' && !(await heldForReview(payload, 'people', personId, viewer.user))) {
    await payload.update({
      collection: 'people',
      id: personId,
      data: { photo: mediaId, _status: 'published' },
      depth: 0,
      user: viewer.user,
      overrideAccess: true,
    })
    return 'published'
  }
  await saveDraft(payload, 'people', viewer.user, { photo: mediaId }, personId)
  return 'pending'
}

/** Publish a batch's remaining drafts (admins only; callers check). */
export async function publishPhotos(payload: Payload, ids: (string | number)[]) {
  let published = 0
  for (const id of ids) {
    await publishDraft(payload, 'entries', String(id))
    published++
  }
  return published
}

export interface PhotoView {
  id: number
  mediaId: number
  url: string
  /** The small copy for grids; the photo itself when there's none. */
  thumbUrl: string
  width?: number
  height?: number
  caption?: string
  date: FuzzyDate | null
  place?: string
  people: { id: string; name: string; slug: string }[]
  /** Waiting for review (the viewer's own, or any for an admin). */
  pending: boolean
  /** Claude's description of the photo, offered as a caption. */
  suggestion?: string
}

/** A photo entry as the gallery and the tagging screen show it; null if its file is gone. */
export function toPhotoView(entry: Entry, people: Map<string, PersonSummary>): PhotoView | null {
  const media = entry.media?.[0]
  if (!media || typeof media !== 'object' || !media.url) return null
  const thumb = media.sizes?.thumbnail
  return {
    id: entry.id,
    mediaId: media.id,
    url: media.url,
    thumbUrl: thumb?.url || media.url,
    width: media.width ?? undefined,
    height: media.height ?? undefined,
    caption: entry.body || undefined,
    date: toFuzzyDate(entry.occurredOn),
    place: entry.place || undefined,
    people: (entry.subjects ?? []).flatMap((s) => {
      const person = people.get(String(idOf(s)))
      return person ? [{ id: person.id, name: person.displayName, slug: person.slug }] : []
    }),
    pending: isPending(entry),
    suggestion: media.description || undefined,
  }
}

/** A page of photos the viewer may see, optionally of one person; newest date first, undated last. */
export async function findPhotos(
  payload: Payload,
  viewer: PhotoViewer,
  { personId, page = 1, limit = PHOTOS_PER_PAGE }: { personId?: string; page?: number; limit?: number },
) {
  return payload.find({
    collection: 'entries',
    where: { and: [visiblePhotos(viewer), ...(personId ? [{ subjects: { in: [personId] } }] : [])] },
    sort: ['-occurredOn.value', '-createdAt'],
    page,
    limit,
    depth: 1,
    // Only what a photo needs from the people tagged (names come from the index).
    populate: { people: { slug: true } },
  })
}
