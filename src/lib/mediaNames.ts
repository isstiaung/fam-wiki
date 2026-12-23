import { ValidationError, type CollectionBeforeChangeHook, type Payload, type PayloadRequest, type Where } from 'payload'
import { getSanitizedUploadFilename } from 'payload/shared'

import { isThumbnailName, nextFilename, uploadName } from '@/lib/uploadRules'

// One name space, two kinds of file. A Media item's own file (`filename`) and
// its photo thumbnail (`sizes.thumbnail.filename`, `<photo>-thumb-<8 hex>.jpg`,
// src/lib/photos.ts) share the files URL (`/api/media/file/<name>`) and, for
// ordinary uploads, the top of the R2 bucket. Payload only keeps `filename`s
// apart from each other, so the rules that keep the two kinds apart live here:
//
//   - a file's own name is never thumbnail-shaped;
//   - a thumbnail's name always is;
//   - no name is used twice, as either kind.
//
// The upload routes pick a name that follows them (storedUploadName,
// freeUploadName), and Media's beforeChange hook (guardMediaNames) holds every
// write to them, whichever way it came: the forms, direct uploads, the admin
// panel and Payload's REST API, a restore.

/** Cleaned the way Payload cleans an upload's name before storing it. Empty when nothing is left. */
function sanitised(name: string) {
  try {
    return getSanitizedUploadFilename(name)
  } catch {
    return ''
  }
}

/**
 * The name an upload asks to be stored under: Payload's cleaning first, then
 * the thumbnail rule, on the cleaned name. In the other order the rule can
 * be dodged with a character the cleaning strips ("a-th?umb-1a2b3c4d.jpg").
 * Repeated until nothing changes, because Payload cleans the name once more
 * when it stores the file and cleaning twice can differ from cleaning once (a
 * name cut at 255 bytes can end in a space, which the next pass strips).
 */
export function storedUploadName(name: string): string {
  let stored = sanitised(name)
  for (let pass = 0; pass < 8; pass++) {
    const next = sanitised(uploadName(stored))
    if (next === stored) return stored || 'upload'
    stored = next
  }
  return 'upload'
}

/** Whether another Media item uses this name, for its file or for its thumbnail. */
async function nameTaken(payload: Payload, name: string, except?: number | string, req?: PayloadRequest) {
  const named: Where = { or: [{ filename: { equals: name } }, { 'sizes.thumbnail.filename': { equals: name } }] }
  const { totalDocs } = await payload.count({
    collection: 'media',
    where: except === undefined ? named : { and: [named, { id: { not_equals: except } }] },
    overrideAccess: true,
    req,
  })
  return totalDocs > 0
}

/**
 * A name close to `desired` that follows the rules above: numbered when
 * taken, the way Payload numbers a normal upload (photo.jpg → photo-1.jpg),
 * and never thumbnail-shaped (numbering can make it so: "a-thumb-9999999.jpg"
 * is followed by "a-thumb-10000000.jpg").
 */
export async function freeUploadName(payload: Payload, desired: string, except?: number | string, req?: PayloadRequest) {
  let name = desired
  for (;;) {
    if (isThumbnailName(name)) name = uploadName(name)
    else if (await nameTaken(payload, name, except, req)) name = nextFilename(name)
    else return name
  }
}

const refused = (message: string) => new ValidationError({ errors: [{ message, path: 'filename' }] })

/**
 * Media's last word on names, after Payload has settled on one. A file
 * Payload is about to store (the request carries it) is renamed to a free
 * name; a name that is only being recorded (a direct upload or a restore,
 * whose bytes are already in R2 under it, or an edit to the item) is refused
 * when it breaks the rules.
 */
export const guardMediaNames: CollectionBeforeChangeHook = async ({ data, originalDoc, req }) => {
  const id = (originalDoc as { id?: number | string } | undefined)?.id
  const before = originalDoc as { filename?: unknown; sizes?: { thumbnail?: { filename?: unknown } } } | undefined

  const name: unknown = data.filename
  if (typeof name === 'string' && name && name !== before?.filename) {
    if (req.file) data.filename = await freeUploadName(req.payload, name, id, req)
    else if (isThumbnailName(name)) throw refused('A file can’t have a name shaped like a photo thumbnail’s.')
    else if (await nameTaken(req.payload, name, id, req)) throw refused('Another file or thumbnail already has this name.')
  }

  const thumbnail: unknown = (data.sizes as { thumbnail?: { filename?: unknown } } | undefined)?.thumbnail?.filename
  if (typeof thumbnail === 'string' && thumbnail && thumbnail !== before?.sizes?.thumbnail?.filename) {
    if (!isThumbnailName(thumbnail)) throw refused('A thumbnail’s name must be shaped like a photo thumbnail’s.')
    if (await nameTaken(req.payload, thumbnail, id, req)) throw refused('Another file or thumbnail already has this thumbnail’s name.')
  }
  return data
}
