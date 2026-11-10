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

/** Whether any entry or person uses this file. */
async function inUse(payload: Payload, id: number) {
  const [entries, people] = await Promise.all([
    payload.count({ collection: 'entries', where: { media: { in: [id] } } }),
    payload.count({ collection: 'people', where: { photo: { equals: id } } }),
  ])
  return entries.totalDocs + people.totalDocs > 0
}

/**
 * Files shared into the app are uploaded before the post exists; if the
 * member never files it, they'd linger. Each new upload tidies away the
 * uploader's own unattached files older than a day.
 */
async function removeOrphans(payload: Payload, user: User) {
  const old = await payload.find({
    collection: 'media',
    where: {
      and: [
        { uploadedBy: { equals: user.id } },
        { createdAt: { less_than: new Date(Date.now() - ORPHAN_AGE_MS).toISOString() } },
      ],
    },
    pagination: false,
    depth: 0,
    select: { createdAt: true },
  })
  for (const m of old.docs) {
    if (!(await inUse(payload, m.id))) await payload.delete({ collection: 'media', id: m.id })
  }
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
