import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Payload } from 'payload'
import { getSanitizedUploadFilename } from 'payload/shared'

import type { LibTranslator } from '@/lib/translator'
import {
  DIRECT_UPLOAD_MAX,
  directUploadProblem,
  nextFilename,
  partLength,
  planParts,
  plainMimeType,
  uploadName,
} from '@/lib/uploadRules'
import { removeOrphans } from '@/lib/uploads'
import type { User } from '@/payload-types'

// Big files go from the browser straight into R2 as a multipart upload
// through the Worker's R2 binding, one part per request, so no request comes
// near Workers' body limit and no R2 API keys are needed. The finished object
// sits where @payloadcms/storage-r2 looks for a client upload
// (`<_objectKey>/<filename>`), so Payload serves, guards and deletes it like
// any other media file.

type Bucket = Pick<R2Bucket, 'createMultipartUpload' | 'resumeMultipartUpload'>

/** A failure to show the member, with the HTTP status to send it with. */
export class UploadError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/**
 * What the browser carries between requests. Signed, so a member can only
 * add parts to an upload they started, of the size and type they declared.
 */
export interface Ticket {
  user: number
  uploadId: string
  objectKey: string
  filename: string
  mimeType: string
  size: number
  expires: number
}

/** R2 drops unfinished multipart uploads after 7 days; ours give up after one. */
const TICKET_LIFETIME_MS = 24 * 60 * 60 * 1000

const maxGigabytes = DIRECT_UPLOAD_MAX / 1024 ** 3

const keyOf = (ticket: Pick<Ticket, 'objectKey' | 'filename'>) => `${ticket.objectKey}/${ticket.filename}`

const signature = (body: string, secret: string) =>
  createHmac('sha256', `direct-upload:${secret}`).update(body).digest('base64url')

export function signTicket(ticket: Ticket, secret: string): string {
  const body = Buffer.from(JSON.stringify(ticket)).toString('base64url')
  return `${body}.${signature(body, secret)}`
}

/** The ticket if it's genuine, unexpired and this member's; otherwise an UploadError. */
export function readTicket(token: unknown, secret: string, user: User, t: LibTranslator, now = Date.now()): Ticket {
  const [body, sig, extra] = typeof token === 'string' ? token.split('.') : []
  const expected = body ? Buffer.from(signature(body, secret)) : undefined
  const given = Buffer.from(sig ?? '')
  if (!body || extra !== undefined || !expected || expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new UploadError(400, t('uploads.failed'))
  }
  const ticket = JSON.parse(Buffer.from(body, 'base64url').toString()) as Ticket
  if (ticket.user !== user.id) throw new UploadError(403, t('uploads.failed'))
  if (ticket.expires <= now) throw new UploadError(410, t('uploads.expired'))
  return ticket
}

/** Cleaned the way Payload cleans a normal upload's name (it throws on names with nothing left). */
function safeFilename(name: string) {
  try {
    return getSanitizedUploadFilename(name)
  } catch {
    return 'upload'
  }
}

/** A filename no other media item has: the files URL is `/api/media/file/<filename>`. */
async function freeFilename(payload: Payload, desired: string) {
  let name = desired
  while ((await payload.count({ collection: 'media', where: { filename: { equals: name } } })).totalDocs) {
    name = nextFilename(name)
  }
  return name
}

export async function startUpload(
  payload: Payload,
  bucket: Bucket,
  user: User,
  file: { name: string; type: string; size: number },
  t: LibTranslator,
) {
  const problem = directUploadProblem(file)
  if (problem === 'notAccepted') throw new UploadError(415, t('uploads.notAccepted', { file: file.name }))
  if (problem === 'tooBig') throw new UploadError(413, t('uploads.tooBig', { file: file.name, max: maxGigabytes }))
  if (problem === 'empty') throw new UploadError(400, t('uploads.empty', { file: file.name }))

  const mimeType = plainMimeType(file)
  const filename = await freeFilename(payload, safeFilename(uploadName(file.name)))
  const objectKey = randomUUID()
  const upload = await bucket.createMultipartUpload(keyOf({ objectKey, filename }), {
    httpMetadata: { contentType: mimeType },
  })
  const ticket: Ticket = {
    user: user.id,
    uploadId: upload.uploadId,
    objectKey,
    filename,
    mimeType,
    size: file.size,
    expires: Date.now() + TICKET_LIFETIME_MS,
  }
  return { token: signTicket(ticket, payload.secret), ...planParts(file.size) }
}

/** Store part `n`; it must be exactly the size the plan says. */
export async function uploadPart(bucket: Bucket, ticket: Ticket, n: number, body: ArrayBuffer, t: LibTranslator) {
  const expected = partLength(ticket.size, planParts(ticket.size), n)
  if (!expected || body.byteLength !== expected) throw new UploadError(400, t('uploads.incomplete'))
  return bucket.resumeMultipartUpload(keyOf(ticket), ticket.uploadId).uploadPart(n, body)
}

/**
 * Join the parts and file the result as Media. The media item is created
 * first, so a filename someone took meanwhile stops us before the object
 * exists; if joining then fails, the item is removed again.
 */
export async function completeUpload(
  payload: Payload,
  bucket: Bucket,
  user: User,
  ticket: Ticket,
  parts: unknown,
  t: LibTranslator,
) {
  const { parts: count } = planParts(ticket.size)
  const uploaded = Array.isArray(parts) ? (parts as Partial<R2UploadedPart>[]) : []
  const complete =
    uploaded.length === count &&
    uploaded.every((p, i) => p?.partNumber === i + 1 && typeof p.etag === 'string' && p.etag.length > 0)
  if (!complete) throw new UploadError(400, t('uploads.incomplete'))

  const upload = bucket.resumeMultipartUpload(keyOf(ticket), ticket.uploadId)
  let id: number
  try {
    const doc = await payload.create({
      collection: 'media',
      // No `file`: the bytes are already in R2. Media's hooks see no req.file,
      // so Claude and Whisper skip it (it's too big for them anyway).
      data: {
        uploadedBy: user.id,
        filename: ticket.filename,
        mimeType: ticket.mimeType,
        filesize: ticket.size,
        _objectKey: ticket.objectKey,
      },
      context: { directUpload: true },
      overrideAccess: true,
      user,
    })
    id = doc.id
  } catch (error) {
    await upload.abort().catch(() => {})
    throw error
  }

  try {
    const object = await upload.complete(uploaded.map((p) => ({ partNumber: p.partNumber!, etag: p.etag! })))
    if (object.size !== ticket.size) throw new UploadError(400, t('uploads.incomplete'))
  } catch (error) {
    // Deleting the item also deletes whatever object made it into R2.
    await payload.delete({ collection: 'media', id }).catch(() => {})
    throw error
  }

  await removeOrphans(payload, user).catch((error) =>
    payload.logger.error({ err: error }, 'Could not tidy unattached uploads'),
  )
  return { id, filename: ticket.filename }
}

/**
 * Throw away the parts of an upload the member cancelled. Best effort: one
 * that already finished or is gone has nothing to throw away, and R2 drops
 * any leftovers after 7 days anyway.
 */
export async function abortUpload(bucket: Bucket, ticket: Ticket) {
  await bucket
    .resumeMultipartUpload(keyOf(ticket), ticket.uploadId)
    .abort()
    .catch(() => {})
}
