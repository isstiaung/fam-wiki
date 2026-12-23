// Which files the wiki accepts and how they travel. Pure, so the share form
// (in the browser) and the upload routes (on the server) apply the same rules.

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

export function mimeTypeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return BY_EXTENSION[ext] ?? 'application/octet-stream'
}

/**
 * Photo thumbnails are stored as `<photo>-thumb-<8 hex>.jpg` (photos.ts) in
 * the same R2 folder and files URL space as uploads, and Payload only checks
 * new names against originals. An upload may not take a thumbnail-shaped
 * name, or it could overwrite (and later delete) a published thumbnail.
 */
const THUMBNAIL_NAME = /-thumb-([0-9a-f]{8})(\.jpe?g)$/i

/** Whether a name has the shape of a photo thumbnail's. */
export const isThumbnailName = (name: string) => THUMBNAIL_NAME.test(name)

/**
 * The same name, no longer thumbnail-shaped. Only safe on the name as it
 * will be stored: use storedUploadName (src/lib/mediaNames.ts), which cleans
 * the name the way Payload does first. Applied to the raw name, a character
 * the cleaning strips ("a-th?umb-1a2b3c4d.jpg") gets past it.
 */
export const uploadName = (name: string) => name.replace(THUMBNAIL_NAME, '-photo-$1$2')

/** A type without its parameters, lower-case: "Audio/Ogg; codecs=opus" → "audio/ogg". */
export const plainType = (type: string) => type.split(';')[0].trim().toLowerCase()

/** The type without parameters, lower-case ("video/mp4"), as an upload stores it. */
export const plainMimeType = (file: { name: string; type: string }) => plainType(mimeTypeOf(file))

/**
 * One photo, audio or video type, or a PDF, and nothing else: the whole
 * string must be the type. The stored type becomes the file's Content-Type,
 * and "image/png,text/html" there is text/html to a browser (the last type
 * wins), so a type that merely starts well isn't good enough.
 */
const ACCEPTED = /^(?:(?:image|audio|video)\/[a-z0-9][a-z0-9.+-]*|application\/pdf)$/

/**
 * SVG and other XML can carry scripts, and files are served from the wiki's
 * own address (/api/media/file/…), where a script would run as the wiki. A
 * family archive has no need for them, so they aren't taken at all, by any
 * route (the upload forms, direct uploads, the admin panel).
 */
const SCRIPTABLE = /^image\/svg|(?:\/|\+)xml$/

/** Whether a file of this type can be added (parameters ignored). */
export function acceptedType(type: string | null | undefined): boolean {
  const plain = plainType(type ?? '')
  return ACCEPTED.test(plain) && !SCRIPTABLE.test(plain)
}

/**
 * Headers for every media file Payload serves (Media's
 * `upload.modifyResponseHeaders`). The upload rules already keep anything a
 * browser would run out of storage; these make sure a file that got in some
 * other way (an older upload, a restore, the bucket itself) still can't act
 * as a page of the wiki:
 *
 * - never guess a type from the bytes;
 * - photos, audio and video: nothing may load or run but the file itself.
 *   Not `sandbox`: opened in a tab of its own, Chromium then can't load the
 *   audio or video at all and Safari shows a player without its controls;
 * - PDFs: no scripts, and nothing else restricted, so the browser's own PDF
 *   viewer isn't blocked (checked in Chromium only; Safari is known to block
 *   plug-in content in a sandboxed document);
 * - anything else: a download, sandboxed, never a page.
 */
export function mediaResponseHeaders({ headers }: { headers: Headers }): Headers {
  headers.set('X-Content-Type-Options', 'nosniff')
  const type = plainType(headers.get('Content-Type') ?? '')
  if (type === 'application/pdf') {
    headers.set('Content-Security-Policy', "script-src 'none'; base-uri 'none'; form-action 'none'")
  } else if (acceptedType(type)) {
    headers.set(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    )
  } else {
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox")
    headers.set('Content-Disposition', 'attachment')
  }
  return headers
}

const MB = 1024 * 1024

/**
 * Files sent with the form go through a server action, which holds the whole
 * request in the Worker's 128 MB of memory (and copies each file once more),
 * so the form carries at most this much; next.config.ts sets the server
 * action body limit just above it. Photos for Claude (5 MB) and voice notes
 * for Whisper (10 MB) fit; only directly uploaded files skip those jobs.
 */
export const FORM_FILES_LIMIT = 24 * MB

/**
 * Anything else goes from the browser straight into R2 in parts, so Workers'
 * 100 MB request limit (Free and Pro plans) never applies. 2 GB covers a long
 * phone video and keeps a family's storage bill small.
 */
export const DIRECT_UPLOAD_MAX = 2 * 1024 * MB

/**
 * R2 needs every part but the last to be the same size and at least 5 MiB,
 * and allows 10,000 parts. 10 MiB keeps each request small enough to retry on
 * a phone connection: a 2 GB video is about 205 parts.
 */
export const PART_SIZE = 10 * MB
const MAX_PARTS = 10_000

export interface PartPlan {
  partSize: number
  parts: number
}

export function planParts(size: number): PartPlan {
  const partSize = Math.max(PART_SIZE, Math.ceil(size / MAX_PARTS))
  return { partSize, parts: Math.max(1, Math.ceil(size / partSize)) }
}

/** Bytes in part `n` (1-based), or 0 if there's no such part. */
export function partLength(size: number, plan: PartPlan, n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > plan.parts) return 0
  return n < plan.parts ? plan.partSize : size - plan.partSize * (plan.parts - 1)
}

/**
 * Smallest files stay with the form while they fit, so photos, voice notes
 * and documents still reach Claude and Whisper; the rest upload directly.
 */
export function splitForForm<F extends { size: number }>(files: F[], limit = FORM_FILES_LIMIT) {
  const form = new Set<F>()
  let total = 0
  for (const file of [...files].sort((a, b) => a.size - b.size)) {
    if (total + file.size > limit) break
    form.add(file)
    total += file.size
  }
  return { form: files.filter((f) => form.has(f)), direct: files.filter((f) => !form.has(f)) }
}

export type UploadProblem = 'notAccepted' | 'tooBig' | 'empty'

/** A name that says SVG or XML is refused whatever type it claims. */
const SCRIPTABLE_EXTENSION = /\.(svg|xml)$/i

/** Why a direct upload can't be accepted, if it can't. */
export function directUploadProblem(file: { name: string; type: string; size: number }): UploadProblem | null {
  if (!acceptedType(mimeTypeOf(file)) || SCRIPTABLE_EXTENSION.test(file.name)) return 'notAccepted'
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return 'empty'
  if (file.size > DIRECT_UPLOAD_MAX) return 'tooBig'
  return null
}

/**
 * The next free name the way Payload picks one for a normal upload:
 * photo.jpg → photo-1.jpg → photo-2.jpg.
 */
export function nextFilename(name: string): string {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  const numbered = base.match(/^(.*)-(\d+)$/)
  return numbered ? `${numbered[1]}-${Number(numbered[2]) + 1}${ext}` : `${base}-1${ext}`
}
