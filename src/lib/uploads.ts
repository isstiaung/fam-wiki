import type { Payload } from 'payload'

import { chunks } from '@/lib/chunks'
import { storedUploadName } from '@/lib/mediaNames'
import { mediaHeldByMerges } from '@/lib/merge/apply'
import type { LibTranslator } from '@/lib/translator'
import { acceptedType, mimeTypeOf, plainMimeType } from '@/lib/uploadRules'
import type { User } from '@/payload-types'

const DAY_MS = 24 * 60 * 60 * 1000
/** Unattached files are kept this long, so a member has time to file them. */
const ORPHAN_AGE_MS = DAY_MS
/** After an upload, only that member's recent files are checked; the nightly run covers the rest. */
const RECENT_MS = 30 * DAY_MS

const idOf = (ref: unknown) => (ref && typeof ref === 'object' ? (ref as { id: number }).id : (ref as number | null))

/**
 * Which of these files something uses: a post, a person's photo or a "Tell
 * the wiki" submission's source, including
 * drafts waiting for review and older versions an admin might restore
 * (pending edits to a published record live only in its versions). A few
 * queries per chunk of files rather than per file.
 */
export async function referencedMedia(payload: Payload, ids: number[]): Promise<Set<number>> {
  const used = new Set<number>()
  const keep = (ref: unknown) => {
    const id = idOf(ref)
    if (id != null) used.add(Number(id))
  }
  for (const part of chunks(ids)) {
    const [entries, people, entryVersions, personVersions, told] = await Promise.all([
      payload.find({ collection: 'entries', where: { media: { in: part } }, pagination: false, depth: 0, select: { media: true }, overrideAccess: true }),
      payload.find({ collection: 'people', where: { photo: { in: part } }, pagination: false, depth: 0, select: { photo: true }, overrideAccess: true }),
      payload.findVersions({ collection: 'entries', where: { 'version.media': { in: part } }, pagination: false, depth: 0, overrideAccess: true }),
      payload.findVersions({ collection: 'people', where: { 'version.photo': { in: part } }, pagination: false, depth: 0, overrideAccess: true }),
      payload.find({ collection: 'tell-submissions', where: { source: { in: part } }, pagination: false, depth: 0, select: { source: true }, overrideAccess: true }),
    ])
    for (const e of entries.docs) (e.media ?? []).forEach(keep)
    for (const p of people.docs) keep(p.photo)
    for (const v of entryVersions.docs) ((v.version as { media?: unknown[] }).media ?? []).forEach(keep)
    for (const v of personVersions.docs) keep((v.version as { photo?: unknown }).photo)
    for (const s of told.docs) keep(s.source)
  }
  // A merged-away person's profile photo, which undoing the merge would put back.
  const held = ids.length ? await mediaHeldByMerges(payload) : new Set<number>()
  return new Set(ids.filter((id) => used.has(Number(id)) || held.has(Number(id))))
}

/**
 * Files shared into the app are uploaded before the post exists; if the
 * member never files them, they'd linger. Removes unattached files older
 * than a day: everyone's (the nightly run), or one uploader's from the last
 * month (after each of their uploads). Returns how many went.
 */
export async function removeOrphans(payload: Payload, uploader?: User): Promise<number> {
  const now = Date.now()
  const old = await payload.find({
    collection: 'media',
    where: {
      and: [
        ...(uploader
          ? [
              { uploadedBy: { equals: uploader.id } },
              { createdAt: { greater_than: new Date(now - RECENT_MS).toISOString() } },
            ]
          : []),
        { createdAt: { less_than: new Date(now - ORPHAN_AGE_MS).toISOString() } },
      ],
    },
    pagination: false,
    depth: 0,
    select: { createdAt: true },
    overrideAccess: true,
  })
  const ids = old.docs.map((m) => m.id)
  const used = await referencedMedia(payload, ids)
  let removed = 0
  for (const id of ids) {
    if (used.has(id)) continue
    await payload.delete({ collection: 'media', id, overrideAccess: true })
    removed++
  }
  return removed
}

/**
 * Store uploaded files as Media, attributed to the uploader. All or nothing:
 * every file is checked before any is stored, and if storing fails part-way
 * the files already stored are removed. `tidy: false` skips removing old
 * unattached files (the bulk photo uploader calls this once per photo).
 */
export async function saveUploads(
  payload: Payload,
  user: User,
  files: File[],
  t: LibTranslator,
  { tidy = true }: { tidy?: boolean } = {},
) {
  for (const file of files) {
    if (!acceptedType(mimeTypeOf(file))) {
      throw new Error(t('uploads.notAccepted', { file: file.name }))
    }
  }

  const ids: number[] = []
  try {
    for (const file of files) {
      const doc = await payload.create({
        collection: 'media',
        data: { uploadedBy: user.id },
        file: {
          data: Buffer.from(await file.arrayBuffer()),
          // Without parameters: it becomes the stored file's Content-Type.
          mimetype: plainMimeType(file),
          // As it will be stored, so it can't end up with a thumbnail's name (see mediaNames.ts).
          name: storedUploadName(file.name),
          size: file.size,
        },
        user,
        overrideAccess: true,
      })
      ids.push(doc.id)
    }
  } catch (error) {
    for (const id of ids) await payload.delete({ collection: 'media', id }).catch(() => {})
    throw error
  }

  if (tidy) {
    await removeOrphans(payload, user).catch((error) =>
      payload.logger.error({ err: error }, 'Could not tidy unattached uploads'),
    )
  }
  return ids
}
