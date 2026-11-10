import type { Payload } from 'payload'

import type { LibTranslator } from '@/lib/translator'
import type { User } from '@/payload-types'

/** Browsers often send an empty type for WhatsApp voice notes and some phone files. */
const BY_EXTENSION: Record<string, string> = {
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  amr: 'audio/amr',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  '3gp': 'video/3gpp',
  pdf: 'application/pdf',
}

export function mimeTypeOf(file: File): string {
  if (file.type) return file.type
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return BY_EXTENSION[ext] ?? 'application/octet-stream'
}

export const ACCEPTED = /^(image|audio|video)\/|^application\/pdf$/

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000

/**
 * Whether anything uses this file: a post or a person's photo, including
 * drafts waiting for review and older versions an admin might restore.
 * Pending edits to a published record live only in its versions.
 */
async function inUse(payload: Payload, id: number) {
  const [entries, people, entryVersions, personVersions] = await Promise.all([
    payload.count({ collection: 'entries', where: { media: { in: [id] } } }),
    payload.count({ collection: 'people', where: { photo: { equals: id } } }),
    payload.countVersions({ collection: 'entries', where: { 'version.media': { in: [id] } } }),
    payload.countVersions({ collection: 'people', where: { 'version.photo': { equals: id } } }),
  ])
  return entries.totalDocs + people.totalDocs + entryVersions.totalDocs + personVersions.totalDocs > 0
}

/**
 * Files shared into the app are uploaded before the post exists; if the
 * member never files them, they'd linger. Removes unattached files older
 * than a day, for one uploader or everyone, and returns how many went.
 */
export async function removeOrphans(payload: Payload, uploader?: User): Promise<number> {
  const old = await payload.find({
    collection: 'media',
    where: {
      and: [
        ...(uploader ? [{ uploadedBy: { equals: uploader.id } }] : []),
        { createdAt: { less_than: new Date(Date.now() - ORPHAN_AGE_MS).toISOString() } },
      ],
    },
    pagination: false,
    depth: 0,
    select: { createdAt: true },
  })
  let removed = 0
  for (const m of old.docs) {
    if (await inUse(payload, m.id)) continue
    await payload.delete({ collection: 'media', id: m.id })
    removed++
  }
  return removed
}

/**
 * Store uploaded files as Media, attributed to the uploader. All or nothing:
 * every file is checked before any is stored, and if storing fails part-way
 * the files already stored are removed.
 */
export async function saveUploads(payload: Payload, user: User, files: File[], t: LibTranslator) {
  for (const file of files) {
    if (!ACCEPTED.test(mimeTypeOf(file))) {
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
          mimetype: mimeTypeOf(file),
          name: file.name,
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

  await removeOrphans(payload, user).catch((error) =>
    payload.logger.error({ err: error }, 'Could not tidy unattached uploads'),
  )
  return ids
}
