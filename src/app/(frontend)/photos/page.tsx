import './photos.css'

import { ImagePlus, Tags } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice } from '../components'
import { Shell } from '../shell/Shell'
import { pageNumber, PhotoPage } from './PhotoPage'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('photos.gallery')
  return { title: t('metaTitle') }
}

/** Every published photo, newest date first, plus the viewer's own waiting for review. */
export default async function PhotosPage({ searchParams }: PageProps<'/photos'>) {
  const query = await searchParams
  const here = currentPath('/photos', query)
  const viewer = await requireViewer(here)
  const t = await getTranslations('photos.gallery')
  const [index, waiting] = await Promise.all([
    loadPeopleIndex(viewer.payload),
    viewer.payload.count({
      collection: 'entries',
      where: {
        and: [
          { type: { equals: 'photo' } },
          { _status: { equals: 'draft' } },
          ...(viewer.role === 'admin' ? [] : [{ submittedBy: { equals: viewer.user.id } }]),
        ],
      },
    }),
  ])

  return (
    <Shell viewer={viewer} path={here} active="photos">
      <h1 className="page-title">{t('heading')}</h1>
      <p className="lede">{t('intro')}</p>
      <Notice message={query.profile === 'published' ? t('profileSet') : query.profile === 'pending' ? t('profileProposed') : undefined} error={query.error} />
      <div className="page-actions">
        <Link className="button" href="/photos/new">
          <ImagePlus aria-hidden="true" />
          {t('upload')}
        </Link>
        {waiting.totalDocs > 0 && (
          <Link className="button secondary" href="/photos/tag">
            <Tags aria-hidden="true" />
            {viewer.role === 'admin' ? t('reviewWaiting', { count: waiting.totalDocs }) : t('tagYours', { count: waiting.totalDocs })}
          </Link>
        )}
      </div>
      <PhotoPage
        viewer={viewer}
        index={index}
        page={pageNumber(query.page)}
        path="/photos"
        empty={
          <p className="empty">
            {t.rich('none', { link: (chunks) => <Link href="/photos/new">{chunks}</Link> })}
          </p>
        }
      />
    </Shell>
  )
}
