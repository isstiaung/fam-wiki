import { configure, TextReader, ZipWriter } from '@zip.js/zip.js/index-native.js'
import type { CollectionSlug, Payload } from 'payload'

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  isVersioned,
  mediaPath,
  objectKeyOf,
  RESTORE_ORDER,
  thumbnailFilename,
  thumbnailPath,
  USER_FIELDS,
  type Manifest,
  type MediaFile,
  type MissingFile,
} from './format'

// Native CompressionStream, no WebAssembly and no web workers: the same code
// runs in the Worker, in Node (scripts/backup.ts) and in the browser.
configure({ useWebWorkers: false })

export type Bucket = Pick<R2Bucket, 'get'>

const PAGE = 200
const encoder = new TextEncoder()

/** A JSON Lines stream that fetches one page at a time, so a big collection never sits in memory whole. */
function jsonLines(fetchPage: (page: number) => Promise<{ docs: unknown[]; hasNextPage: boolean }>, count: (n: number) => void) {
  let page = 1
  let more = true
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!more) return controller.close()
      const result = await fetchPage(page++)
      more = result.hasNextPage
      count(result.docs.length)
      if (result.docs.length) controller.enqueue(encoder.encode(result.docs.map((d) => JSON.stringify(d)).join('\n') + '\n'))
      if (!more) controller.close()
    },
  })
}

const pick = (doc: Record<string, unknown>, fields: readonly string[]) =>
  Object.fromEntries(fields.filter((f) => f in doc).map((f) => [f, doc[f]]))

/**
 * Write a full backup as a zip into `writable`: every collection (accounts
 * without passwords or sessions), the version history of moderated records
 * (which is also where pending drafts live), the kinship terms, and every
 * media file from R2. Entries go in one at a time, so memory stays flat
 * however big the archive gets.
 */
export async function writeBackup(
  payload: Payload,
  bucket: Bucket,
  writable: WritableStream<Uint8Array>,
  { commit = process.env.APP_COMMIT || null }: { commit?: string | null } = {},
) {
  const zip = new ZipWriter(writable)
  const counts: Record<string, number> = {}
  const tally = (key: string) => (n: number) => {
    counts[key] = (counts[key] ?? 0) + n
  }
  const common = { depth: 0, overrideAccess: true, limit: PAGE, sort: 'id', pagination: true } as const

  try {
    for (const slug of RESTORE_ORDER) {
      counts[slug] = 0
      await zip.add(
        `data/${slug}.jsonl`,
        jsonLines(async (page) => {
          const result = await payload.find({ ...common, collection: slug as CollectionSlug, page })
          const docs = (result.docs as unknown as Record<string, unknown>[]).map((d) =>
            slug === 'users' ? pick(d, USER_FIELDS) : d,
          )
          return { docs, hasNextPage: result.hasNextPage }
        }, tally(slug)),
      )
      if (isVersioned(slug)) {
        const key = `versions/${slug}`
        counts[key] = 0
        await zip.add(
          `${key}.jsonl`,
          jsonLines(async (page) => {
            const result = await payload.findVersions({ ...common, collection: slug, page })
            return { docs: result.docs, hasNextPage: result.hasNextPage }
          }, tally(key)),
        )
      }
    }

    const kinship = await payload.findGlobal({ slug: 'kinship-terms', depth: 0, overrideAccess: true })
    await zip.add('globals/kinship-terms.json', new TextReader(JSON.stringify(kinship)))

    const { files: media, missing } = await addMedia(payload, bucket, zip)
    counts.mediaFiles = media.length

    const migration = await payload.find({
      collection: 'payload-migrations',
      sort: '-name',
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    const manifest: Manifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: new Date().toISOString(),
      commit,
      schema: (migration.docs[0]?.name as string | undefined) ?? null,
      counts,
      media,
      missing,
    }
    await zip.add('manifest.json', new TextReader(JSON.stringify(manifest, null, 2)))
    await zip.close()
    return manifest
  } catch (error) {
    // A truncated zip must fail loudly rather than download as if complete.
    await writable.abort(error).catch(() => {})
    throw error
  }
}

/**
 * Each media item's original file and its thumbnail, if it has one, stored
 * uncompressed (photos and video are compressed already). Files missing from
 * R2 are listed in the manifest, so whoever restores the backup sees them.
 */
async function addMedia(payload: Payload, bucket: Bucket, zip: ZipWriter<unknown>) {
  const files: MediaFile[] = []
  const missing: MissingFile[] = []
  for (let page = 1, more = true; more; page++) {
    const result = await payload.find({
      collection: 'media',
      depth: 0,
      overrideAccess: true,
      limit: PAGE,
      page,
      sort: 'id',
    })
    more = result.hasNextPage
    for (const doc of result.docs as unknown as Record<string, unknown>[]) {
      const filename = doc.filename as string | undefined
      if (!filename) continue
      const object = await bucket.get(objectKeyOf(doc))
      if (!object) {
        payload.logger.warn({ media: doc.id, filename }, 'Backup: media file missing from R2')
        missing.push({ id: doc.id as number, filename })
        continue
      }
      const path = mediaPath(doc.id as number, filename)
      await zip.add(path, object.body as ReadableStream, { level: 0, uncompressedSize: object.size })
      const file: MediaFile = {
        id: doc.id as number,
        path,
        filename,
        mimeType: (doc.mimeType as string | undefined) ?? 'application/octet-stream',
        size: object.size,
      }
      // The thumbnail sits in the same folder under its own name.
      const thumbName = thumbnailFilename(doc)
      const thumb = thumbName ? await bucket.get(objectKeyOf({ ...doc, filename: thumbName })) : null
      if (thumbName && thumb) {
        file.thumbnail = { path: thumbnailPath(doc.id as number, thumbName), filename: thumbName, size: thumb.size }
        await zip.add(file.thumbnail.path, thumb.body as ReadableStream, { level: 0, uncompressedSize: thumb.size })
      } else if (thumbName) {
        payload.logger.warn({ media: doc.id, filename: thumbName }, 'Backup: thumbnail missing from R2')
        missing.push({ id: doc.id as number, filename, thumbnail: true })
      }
      files.push(file)
    }
  }
  return { files, missing }
}

/** `family-wiki-backup-2026-11-10.zip` */
export const backupFilename = (now = new Date()) => `family-wiki-backup-${now.toISOString().slice(0, 10)}.zip`
