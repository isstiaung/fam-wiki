'use server'

import { revalidatePath } from 'next/cache.js'
import { redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { pendingEditByOther } from '@/lib/moderation'
import { safeReturnTo } from '@/auth/returnTo'
import { MAX_IN } from '@/lib/chunks'
import { loadPeopleIndex } from '@/lib/family/load'
import {
  canDeletePhoto,
  canSeePhoto,
  photoForViewer,
  publishPhotos as publishPhotoDrafts,
  readPhotoTags,
  savePhoto,
  setProfilePhoto as setPersonPhoto,
  toPhotoView,
  wasEverPublished,
  type PhotoView,
} from '@/lib/photos'
import { requireViewer } from '@/lib/viewer'
import type { Entry } from '@/payload-types'
import { fail, firstId, publishedPeople, text } from '../formInput'

// Every action re-checks the viewer and whitelists its input; writes run
// with overrideAccess (see src/lib/photos.ts and src/lib/moderation.ts).

/** The saved photo, or a message to show. */
export type SaveResult = { photo?: PhotoView; error?: string }

/** Save one photo's tags from the tagging screen. */
export async function savePhotoTags(input: {
  id: number
  people: string[]
  caption: string
  date: string
  circa: boolean
  place: string
}): Promise<SaveResult> {
  const viewer = await requireViewer('/photos/tag')
  const t = await getTranslations('photos.tag')
  const doc = await photoForViewer(viewer.payload, viewer, Number(input?.id) || 0)
  if (!doc) return { error: t('notFound') }

  const tags = readPhotoTags(input ?? {})
  if (tags === 'invalidDate') return { error: t('dateFormat') }
  // Only people in the published tree can be tagged.
  tags.people = (await publishedPeople(viewer, tags.people)).map((p) => String(p.id))

  // Two members re-tagging a live photo: the second would silently replace
  // the first's pending change, so wait until it's reviewed.
  const blocked = await pendingEditByOther(viewer.payload, 'entries', doc.id, viewer.user)
  if (blocked) {
    const ta = await getTranslations('actions')
    return { error: ta('pendingByOther', { who: blocked.name || ta('someone') }) }
  }
  await savePhoto(viewer.payload, viewer, doc, tags)
  const [saved, index] = await Promise.all([
    photoForViewer(viewer.payload, viewer, doc.id),
    loadPeopleIndex(viewer.payload),
  ])
  const view = saved && toPhotoView(saved, index)
  if (!view) return { error: t('notFound') }
  return { photo: view }
}

/** Admins: publish every photo in this list that's still waiting. */
export async function publishPhotos(ids: number[]): Promise<{ ok: boolean; published: number }> {
  const viewer = await requireViewer('/photos/tag')
  if (viewer.role !== 'admin') return { ok: false, published: 0 }
  const drafts = await viewer.payload.find({
    collection: 'entries',
    where: {
      and: [
        { id: { in: (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger).slice(0, MAX_IN) } },
        { type: { equals: 'photo' } },
      ],
    },
    draft: true,
    pagination: false,
    depth: 0,
    select: { _status: true },
  })
  const pending = drafts.docs.filter((d) => d._status !== 'published').map((d) => d.id)
  const published = await publishPhotoDrafts(viewer.payload, pending)
  revalidatePath('/photos')
  return { ok: true, published }
}

/** Throw away a photo: admins any, members their own that never went live. */
export async function deletePhoto(id: number): Promise<{ ok: boolean; error?: string }> {
  const viewer = await requireViewer('/photos/tag')
  const t = await getTranslations('photos.tag')
  const doc = await photoForViewer(viewer.payload, viewer, Number(id) || 0)
  if (!doc || !canDeletePhoto(viewer, doc, await wasEverPublished(viewer.payload, 'entries', doc.id))) {
    return { ok: false, error: t('cantDelete') }
  }
  // The entry takes its file with it (Entries afterDelete), thumbnail included,
  // so not while it's someone's profile photo (or proposed as one).
  const media = doc.media?.[0]
  const mediaId = typeof media === 'object' ? media?.id : media
  if (mediaId) {
    const [people, proposed] = await Promise.all([
      viewer.payload.count({ collection: 'people', where: { photo: { equals: mediaId } } }),
      viewer.payload.countVersions({ collection: 'people', where: { 'version.photo': { equals: mediaId } } }),
    ])
    if (people.totalDocs + proposed.totalDocs) return { ok: false, error: t('isProfilePhoto') }
  }
  await viewer.payload.delete({ collection: 'entries', id: doc.id, overrideAccess: true })
  return { ok: true }
}

/** "Set as profile photo" for someone tagged in the photo. */
export async function setProfilePhoto(formData: FormData) {
  const viewer = await requireViewer('/photos')
  const t = await getTranslations('photos.profile')
  const back = safeReturnTo(text(formData, 'back'))
  const [person] = await publishedPeople(viewer, [firstId(formData, 'person') ?? ''].filter(Boolean))
  const photoId = firstId(formData, 'photo')
  if (!person || !photoId) fail(back, t('failed'))

  // Members may only use a photo they can see; the live version, so a
  // pending edit can't smuggle in someone else's file.
  const doc = (await viewer.payload.findByID({
    collection: 'entries',
    id: photoId,
    depth: 0,
    disableErrors: true,
  })) as Entry | null
  const media = doc?.media?.[0]
  const tagged = (doc?.subjects ?? []).some((s) => String(typeof s === 'object' ? s.id : s) === String(person.id))
  if (!canSeePhoto(viewer, doc) || !media || !tagged) fail(back, t('failed'))

  // As on Edit details: a member mustn't build a draft on top of someone
  // else's pending edit to this person (it would carry it under their name).
  const blocked = await pendingEditByOther(viewer.payload, 'people', person.id, viewer.user)
  if (blocked) {
    const ta = await getTranslations('actions')
    fail(back, ta('pendingByOther', { who: blocked.name || ta('someone') }))
  }

  const result = await setPersonPhoto(
    viewer.payload,
    viewer,
    String(person.id),
    typeof media === 'object' ? media.id : media,
  )
  revalidatePath(`/p/${person.slug}`)
  const sep = back.includes('?') ? '&' : '?'
  redirect(`${back}${sep}profile=${result}`)
}
