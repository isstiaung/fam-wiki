import '../../forms.css'
import '../photos.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { isOwnPhotoBatch } from '@/lib/changeSets'
import { loadPeopleIndex } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { canDeletePhoto, canSeePhoto, dateInputValue, everPublishedIds, photoForViewer, toPhotoView } from '@/lib/photos'
import { currentPath, requireViewer } from '@/lib/viewer'
import type { Entry } from '@/payload-types'
import { Shell } from '../../shell/Shell'
import { TagPhotos, type TagPhoto } from './TagPhotos'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('photos.tag')
  return { title: t('metaTitle') }
}

/** At most this many photos on one tagging screen (an upload batch is usually smaller). */
const MAX_PHOTOS = 500

/**
 * Tag photos fast: an upload batch (`?set=`), one photo (`?photo=`), or
 * without either, the viewer's photos still waiting for review (for admins,
 * everyone's).
 */
export default async function TagPage({ searchParams }: PageProps<'/photos/tag'>) {
  const query = await searchParams
  const here = currentPath('/photos/tag', query)
  const viewer = await requireViewer(here)
  const t = await getTranslations('photos.tag')
  const tc = await getTranslations('common')
  const { payload } = viewer
  const set = typeof query.set === 'string' ? query.set : undefined
  const photoId = typeof query.photo === 'string' && /^\d+$/.test(query.photo) ? query.photo : undefined

  // Members tag their own batches; admins anyone's (from the review queue).
  if (set && viewer.role !== 'admin' && !isOwnPhotoBatch(set, viewer.user.id)) notFound()

  let docs: Entry[]
  if (photoId) {
    const doc = await photoForViewer(payload, viewer, photoId)
    if (!doc) notFound()
    docs = [doc]
  } else {
    const found = await payload.find({
      collection: 'entries',
      where: {
        and: [
          { type: { equals: 'photo' } },
          ...(set
            ? [{ changeSet: { equals: set } }]
            : [
                { _status: { equals: 'draft' } },
                ...(viewer.role === 'admin' ? [] : [{ submittedBy: { equals: viewer.user.id } }]),
              ]),
        ],
      },
      // The latest version of each, so pending tags show.
      draft: true,
      sort: 'createdAt',
      limit: MAX_PHOTOS,
      depth: 1,
      populate: { people: { slug: true } },
    })
    docs = found.docs.filter((d) => canSeePhoto(viewer, d))
  }

  // Members may remove their own photos only until they first go live.
  const everPublished = viewer.role === 'admin' ? new Set<number>() : await everPublishedIds(payload, docs.map((d) => d.id))
  const [index, graph, places] = await Promise.all([
    loadPeopleIndex(payload),
    viewerGraph(viewer),
    payload.find({
      collection: 'entries',
      // Published places, plus the viewer's own drafts: never another member's unreviewed text.
      where: {
        and: [
          { type: { equals: 'photo' } },
          { place: { exists: true } },
          {
            or: [
              { _status: { equals: 'published' } },
              ...(viewer.role === 'admin' ? [{ _status: { equals: 'draft' } }] : [{ submittedBy: { equals: viewer.user.id } }]),
            ],
          },
        ],
      },
      limit: 1000,
      depth: 0,
      select: { place: true },
    }),
  ])
  const labels = shortLabels(viewer, graph, index.keys(), await getTranslations('lib'))
  const people = [...index.values()].map((p) => ({ id: p.id, name: p.displayName, nicknames: p.nicknames, label: labels.get(p.id) }))
  const photos: TagPhoto[] = docs.flatMap((doc) => {
    const view = toPhotoView(doc, index)
    if (!view) return []
    const canDelete = canDeletePhoto(viewer, doc, everPublished.has(doc.id))
    return [{ ...view, dateInput: dateInputValue(view.date), circa: Boolean(view.date?.circa), canDelete }]
  })
  const placeNames = [...new Set(places.docs.map((d) => d.place?.trim()).filter((p): p is string => Boolean(p)))].sort()

  return (
    <Shell viewer={viewer} path={here} active="photos">
      <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
        <Link href="/photos">{t('breadcrumbPhotos')}</Link> / {t('breadcrumb')}
      </nav>
      <h1 className="page-title">{t('heading')}</h1>
      <p className="lede form-intro">{viewer.role === 'admin' ? t('introAdmin') : t('introMember')}</p>
      {photos.length ? (
        <TagPhotos photos={photos} people={people} places={placeNames} isAdmin={viewer.role === 'admin'} />
      ) : (
        <p className="empty">
          {t.rich('nothingToTag', { link: (chunks) => <Link href="/photos/new">{chunks}</Link> })}
        </p>
      )}
    </Shell>
  )
}
