import { getTranslations } from 'next-intl/server'

import { UploadError } from '@/lib/directUpload'
import { createPhoto, photoChangeSet, storeThumbnail } from '@/lib/photos'
import { FORM_FILES_LIMIT, mimeTypeOf } from '@/lib/uploadRules'
import { saveUploads } from '@/lib/uploads'
import { mediaBucket } from '@/payload.config'
import { uploadRoute } from '../../uploads/handler'

/**
 * Add one photo from the bulk uploader: multipart with either `file` (up to
 * FORM_FILES_LIMIT, the usual path, so Claude reads it) or `media`, the id of
 * a big photo the browser already sent straight to R2 (src/lib/directUpload.ts).
 * Optional `thumb` is the small JPEG made in the browser. The photo becomes a
 * draft entry in the batch named by the X-Photo-Batch header (a custom header,
 * so another site can't post here). Answers `{ id, media }`.
 */
export const POST = uploadRoute(async ({ request, payload, user, t }) => {
  const tPhotos = await getTranslations('photos.upload')
  const changeSet = photoChangeSet(user.id, request.headers.get('x-photo-batch'))
  if (!changeSet) throw new UploadError(400, t('uploads.failed'))
  const length = Number(request.headers.get('content-length') ?? 0)
  // The form limit plus room for the thumbnail and fields.
  if (length > FORM_FILES_LIMIT + 1024 * 1024) throw new UploadError(413, tPhotos('tooBigForForm'))

  const form = await request.formData()
  const file = form.get('file')
  const mediaId = String(form.get('media') ?? '')
  const thumb = form.get('thumb')
  const size = { width: Number(form.get('width')), height: Number(form.get('height')) }

  let media
  if (file instanceof File && file.size > 0) {
    if (!mimeTypeOf(file).startsWith('image/')) throw new UploadError(415, tPhotos('notAPhoto', { file: file.name }))
    try {
      const [id] = await saveUploads(payload, user, [file], t, { tidy: false })
      media = await payload.findByID({ collection: 'media', id, depth: 0 })
    } catch (error) {
      throw new UploadError(400, error instanceof Error ? error.message : t('uploads.failed'))
    }
  } else if (/^\d+$/.test(mediaId)) {
    // A direct upload: only the uploader's own photo, and only once.
    const found = await payload.find({
      collection: 'media',
      where: { and: [{ id: { equals: mediaId } }, { uploadedBy: { equals: user.id } }, { kind: { equals: 'photo' } }] },
      limit: 1,
      depth: 0,
    })
    media = found.docs[0]
    const used = media && (await payload.count({ collection: 'entries', where: { media: { in: [media.id] } } })).totalDocs
    if (!media || used) throw new UploadError(400, t('uploads.failed'))
    // Payload never saw these bytes, so it doesn't know the size; the browser does.
    if (!media.width && size.width > 0 && size.height > 0) {
      media = await payload.update({
        collection: 'media',
        id: media.id,
        data: { width: Math.round(size.width), height: Math.round(size.height) },
        depth: 0,
        overrideAccess: true,
      })
    }
  } else {
    throw new UploadError(400, t('uploads.failed'))
  }

  if (thumb instanceof File && thumb.size > 0) {
    await storeThumbnail(payload, mediaBucket, media, new Uint8Array(await thumb.arrayBuffer()), {
      width: Number(form.get('thumbWidth')),
      height: Number(form.get('thumbHeight')),
    }).catch((error) => payload.logger.error({ err: error, media: media.id }, 'Could not store a thumbnail'))
  }

  const id = await createPhoto(payload, user, media.id, changeSet)
  return Response.json({ id, media: media.id })
})
