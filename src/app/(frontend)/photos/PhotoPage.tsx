import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatFuzzyDate } from '@/lib/family/format'
import type { PersonSummary } from '@/lib/family/load'
import { findPhotos, PHOTOS_PER_PAGE, toPhotoView } from '@/lib/photos'
import type { LibTranslator } from '@/lib/translator'
import type { Viewer } from '@/lib/viewer'
import { PhotoGallery, type GalleryPhoto } from './PhotoGallery'

/** Gallery-ready photos: no AI suggestion (that's for taggers), dates formatted. */
export function galleryPhotos(
  docs: Parameters<typeof toPhotoView>[0][],
  index: Map<string, PersonSummary>,
  t: LibTranslator,
): GalleryPhoto[] {
  return docs.flatMap((doc) => {
    const view = toPhotoView(doc, index)
    if (!view) return []
    const { suggestion: _suggestion, ...photo } = view
    return [{ ...photo, when: formatFuzzyDate(photo.date, t) }]
  })
}

/** `?page=` as a page number, 1 when missing or nonsense. */
export const pageNumber = (value: unknown) => {
  const n = typeof value === 'string' ? Number(value) : NaN
  return Number.isInteger(n) && n > 0 && n < 10_000 ? n : 1
}

/**
 * One page of a gallery — everyone's photos, or one person's — with links to
 * the pages before and after. Thumbnails load lazily as they scroll in.
 */
export async function PhotoPage({
  viewer,
  index,
  personId,
  page,
  path,
  profileFor,
  limit = PHOTOS_PER_PAGE,
  empty,
}: {
  viewer: Viewer
  index: Map<string, PersonSummary>
  personId?: string
  page: number
  /** This page's path, for the page links and to come back to. */
  path: string
  profileFor?: { id: string; name: string }
  limit?: number
  empty: React.ReactNode
}) {
  const t = await getTranslations('photos.gallery')
  const found = await findPhotos(viewer.payload, viewer, { personId, page, limit })
  const photos = galleryPhotos(found.docs, index, await getTranslations('lib'))
  if (!photos.length && page === 1) return <>{empty}</>
  const link = (n: number) => (n === 1 ? path : `${path}?page=${n}`)
  const back = link(found.page ?? page)

  return (
    <>
      <p className="muted small photo-count">{t('count', { count: found.totalDocs })}</p>
      <PhotoGallery photos={photos} profileFor={profileFor} back={back} />
      {found.totalPages > 1 && (
        <nav className="pager" aria-label={t('pages')}>
          {found.hasPrevPage && found.prevPage ? <Link href={link(found.prevPage)}>{t('newer')}</Link> : <span />}
          <span className="muted">{t('pageOf', { page: found.page ?? page, pages: found.totalPages })}</span>
          {found.hasNextPage && found.nextPage ? <Link href={link(found.nextPage)}>{t('older')}</Link> : <span />}
        </nav>
      )}
    </>
  )
}
