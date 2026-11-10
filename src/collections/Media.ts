import { MissingFile, type Access, type CollectionAfterChangeHook, type CollectionConfig } from 'payload'

import { adminOnly, isActive, isAdmin } from '@/access'
import { runInBackground } from '@/lib/background'
import { refId } from '@/lib/family/load'
import { anthropic, canExtract, extractFile, extractionEnabled } from '@/lib/extract'
import { canTranscribe, isAudioOrVideo, transcribeMedia, whisperRunner } from '@/lib/transcribe'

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

/**
 * Members may open a file only once it's part of something published — a
 * post or a person's photo — or if they uploaded it themselves. Pending
 * posts' files, and files shared in but never filed, stay private. Also
 * applies to the file URLs themselves (Payload checks it when serving).
 */
const readMedia: Access = async ({ req: { user, payload } }) => {
  if (isAdmin(user)) return true
  if (!isActive(user)) return false
  const published = { _status: { equals: 'published' } } as const
  const [entries, people] = await Promise.all([
    payload.find({ collection: 'entries', where: published, pagination: false, depth: 0, select: { media: true } }),
    payload.find({ collection: 'people', where: published, pagination: false, depth: 0, select: { photo: true } }),
  ])
  const ids = [
    ...entries.docs.flatMap((e) => (e.media ?? []).map((m) => refId(m))),
    ...people.docs.map((p) => refId(p.photo)),
  ].filter((id): id is string => Boolean(id))
  return { or: [{ uploadedBy: { equals: user.id } }, ...(ids.length ? [{ id: { in: ids } }] : [])] }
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
        data.kind = kindOf(data.mimeType)
        if (operation === 'create' && req.user && !data.uploadedBy) data.uploadedBy = req.user.id
        return data
      },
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
    mimeTypes: ['image/*', 'audio/*', 'video/*', 'application/pdf'],
  },
}
