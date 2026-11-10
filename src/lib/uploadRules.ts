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
export const uploadName = (name: string) => name.replace(/-thumb-([0-9a-f]{8})(\.jpe?g)$/i, '-photo-$1$2')

export const ACCEPTED = /^(image|audio|video)\/|^application\/pdf$/

/** The type without parameters, lower-case ("video/mp4"), as a direct upload stores it. */
export const plainMimeType = (file: { name: string; type: string }) =>
  mimeTypeOf(file).split(';')[0].trim().toLowerCase()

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

/**
 * SVG and other XML can carry scripts. Payload checks them when they come
 * through the server; a direct upload never does, so it can't be one.
 */
const NEEDS_SERVER_CHECK = /(\/|\+)xml$/i
const NEEDS_SERVER_CHECK_EXTENSION = /\.(svg|xml)$/i

/** Why a direct upload can't be accepted, if it can't. */
export function directUploadProblem(file: { name: string; type: string; size: number }): UploadProblem | null {
  const mimeType = plainMimeType(file)
  if (!ACCEPTED.test(mimeType) || NEEDS_SERVER_CHECK.test(mimeType) || NEEDS_SERVER_CHECK_EXTENSION.test(file.name)) {
    return 'notAccepted'
  }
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
