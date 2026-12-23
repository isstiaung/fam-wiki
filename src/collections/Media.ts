import { MissingFile, ValidationError, type Access, type CollectionAfterChangeHook, type CollectionConfig, type Payload } from 'payload'

import { adminOnly, isActive, isAdmin } from '@/access'
import { runInBackground } from '@/lib/background'
import { anthropic, canExtract, extractFile, extractionEnabled } from '@/lib/extract'
import { guardMediaNames } from '@/lib/mediaNames'
import { canTranscribe, isAudioOrVideo, transcribeMedia, whisperRunner } from '@/lib/transcribe'
import { acceptedType, mediaResponseHeaders } from '@/lib/uploadRules'

const kindOf = (mimeType?: string | null) => {
  if (!mimeType) return 'document'
  if (mimeType.startsWith('image/')) return 'photo'
  if (mimeType.startsWith('audio/')) return 'audio'
  if (mimeType.startsWith('video/')) return 'video'
  return 'document'
}

/** Read new photos and documents with Claude, after the upload has returned. */
const extractText: CollectionAfterChangeHook = ({ doc, operation, req }) => {
  const file = req.file
  if (operation !== 'create' || !file || !extractionEnabled() || !canExtract(doc.mimeType, file.size)) {
    return doc
  }
  const { payload } = req
  runInBackground(
    extractFile(anthropic(), { data: file.data, mimeType: doc.mimeType })
      .then((result) =>
        payload.update({
          collection: 'media',
          id: doc.id,
          data: {
            extractedText: result?.extracted_text || null,
            description: result?.description || null,
            processedAt: new Date().toISOString(),
          },
          overrideAccess: true,
        }),
      )
      .catch((error) => payload.logger.error({ err: error, media: doc.id }, 'Text extraction failed')),
  )
  return doc
}

/** Transcribe new voice notes and short videos, after the upload has returned. */
const transcribe: CollectionAfterChangeHook = ({ doc, operation, req }) => {
  const file = req.file
  if (operation !== 'create' || !file || !isAudioOrVideo(doc.mimeType)) return doc
  const whisper = whisperRunner()
  if (!whisper) return doc
  const { payload } = req
  if (!canTranscribe(doc.mimeType, file.size)) {
    payload.logger.info({ media: doc.id, size: file.size }, 'Too large to transcribe')
    return doc
  }
  runInBackground(
    transcribeMedia(
      payload,
      { id: doc.id, data: file.data },
      { whisper, claude: extractionEnabled() ? anthropic() : null },
    ).catch((error) => payload.logger.error({ err: error, media: doc.id }, 'Transcription failed')),
  )
  return doc
}

/** Whether a published post or a published person's photo uses this file. */
async function publishedUse(payload: Payload, id: number | string) {
  const published = { _status: { equals: 'published' } } as const
  const [entries, people] = await Promise.all([
    payload.count({ collection: 'entries', where: { and: [published, { media: { in: [id] } }] }, overrideAccess: true }),
    payload.count({ collection: 'people', where: { and: [published, { photo: { equals: id } }] }, overrideAccess: true }),
  ])
  return entries.totalDocs + people.totalDocs > 0
}

/**
 * Members may open a file only once it's part of something published — a
 * post or a person's photo — or if they uploaded it themselves. Pending
 * posts' files, and files shared in but never filed, stay private. Also
 * applies to the file URLs themselves (Payload checks it when serving).
 *
 * One file at a time (a file URL or a lookup by id) is checked directly;
 * listing media shows members only their own uploads, since pages load
 * published files server-side. Never build a list of every published id:
 * D1 caps a query at 100 parameters.
 */
const readMedia: Access = async ({ id, data, req: { user, payload } }) => {
  if (isAdmin(user)) return true
  if (!isActive(user)) return false
  const own = { uploadedBy: { equals: user.id } }
  const filename = typeof data?.filename === 'string' ? data.filename : undefined
  const ids =
    id !== undefined
      ? [id]
      : filename
        ? (
            await payload.find({
              collection: 'media',
              // A thumbnail is served under its own name but shares the photo's access.
              where: { or: [{ filename: { equals: filename } }, { 'sizes.thumbnail.filename': { equals: filename } }] },
              limit: 5,
              depth: 0,
              select: { filename: true },
              overrideAccess: true,
            })
          ).docs.map((m) => m.id)
        : []
  for (const target of ids) if (await publishedUse(payload, target)) return { id: { equals: target } }
  return own
}

export const Media: CollectionConfig = {
  slug: 'media',
  admin: { useAsTitle: 'filename', defaultColumns: ['filename', 'kind', 'uploadedBy'] },
  access: {
    read: readMedia,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  hooks: {
    afterChange: [extractText, transcribe],
    beforeChange: [
      ({ data, req, operation }) => {
        // Only direct uploads (src/lib/directUpload.ts) create an item without a file.
        if (operation === 'create' && !req.file && !req.context.directUpload) throw new MissingFile(req.t)
        // The last check on every route in (forms, direct uploads, the admin panel, a restore), on the
        // type Payload settled on after reading the bytes: it becomes the file's Content-Type, and
        // files are served from the wiki's own address. No SVG or XML, and no second type riding along.
        if (typeof data.mimeType === 'string' && (req.file || operation === 'create') && !acceptedType(data.mimeType)) {
          throw new ValidationError({
            errors: [{ message: 'Only photos, audio, video and PDFs can be added (not SVG).', path: 'file' }],
          })
        }
        data.kind = kindOf(data.mimeType)
        if (operation === 'create' && req.user && !data.uploadedBy) data.uploadedBy = req.user.id
        return data
      },
      // No file may take a thumbnail's name, nor a thumbnail a file's (src/lib/mediaNames.ts).
      guardMediaNames,
    ],
  },
  fields: [
    { name: 'alt', type: 'text', admin: { description: 'Describe the photo for screen readers.' } },
    {
      name: 'kind',
      type: 'select',
      index: true,
      admin: { readOnly: true },
      options: [
        { label: 'Photo', value: 'photo' },
        { label: 'Audio', value: 'audio' },
        { label: 'Video', value: 'video' },
        { label: 'Document', value: 'document' },
      ],
    },
    { name: 'uploadedBy', type: 'relationship', relationTo: 'users', admin: { readOnly: true } },
    {
      type: 'collapsible',
      label: 'Extracted text',
      admin: { initCollapsed: true },
      fields: [
        {
          name: 'extractedText',
          type: 'textarea',
          admin: { description: 'Text read from a scanned document or photo (AI-generated, editable).' },
        },
        {
          name: 'description',
          type: 'textarea',
          admin: { description: 'What the photo or document shows (AI-generated, editable).' },
        },
        {
          name: 'transcript',
          type: 'textarea',
          admin: { description: 'Voice note or video transcript, as transcribed.' },
        },
        {
          name: 'transcriptClean',
          type: 'textarea',
          admin: { description: 'Transcript with punctuation and obvious mis-hearings fixed.' },
        },
        { name: 'processedAt', type: 'date', admin: { readOnly: true } },
      ],
    },
  ],
  upload: {
    // Workers have no `sharp`, so no resizing, cropping or focal points.
    crop: false,
    focalPoint: false,
    // Direct uploads are already in R2 when their item is created; the
    // beforeChange hook above still requires a file from everyone else.
    filesRequiredOnCreate: false,
    // Never generated here (no `sharp` on Workers): the photo uploader makes
    // a small JPEG in the browser and src/lib/photos.ts stores it as this
    // size, so Payload serves it under the same access rules as the original
    // and deletes it along with it.
    imageSizes: [{ name: 'thumbnail', width: 480 }],
    adminThumbnail: 'thumbnail',
    mimeTypes: ['image/*', 'audio/*', 'video/*', 'application/pdf'],
    // nosniff and a Content-Security-Policy on every file served (see mediaResponseHeaders).
    modifyResponseHeaders: mediaResponseHeaders,
  },
}
