import '../../forms.css'
import '../photos.css'

import { randomUUID } from 'node:crypto'
import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { photoChangeSet } from '@/lib/photos'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Shell } from '../../shell/Shell'
import { BulkUpload } from './BulkUpload'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('photos.upload')
  return { title: t('metaTitle') }
}

/** Bulk upload: many photos at once, then on to tagging. */
export default async function NewPhotosPage({ searchParams }: PageProps<'/photos/new'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/photos/new', query))
  const t = await getTranslations('photos.upload')
  const tc = await getTranslations('common')
  const batch = randomUUID()

  return (
    <Shell viewer={viewer} path={currentPath('/photos/new', query)} active="photos">
      <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
        <Link href="/photos">{t('breadcrumbPhotos')}</Link> / {t('breadcrumb')}
      </nav>
      <h1 className="page-title">{t('heading')}</h1>
      <p className="lede form-intro">{viewer.role === 'admin' ? t('introAdmin') : t('introMember')}</p>
      {/* A new batch each visit: these photos are reviewed and tagged together. */}
      <BulkUpload batch={batch} tagHref={`/photos/tag?set=${encodeURIComponent(photoChangeSet(viewer.user.id, batch)!)}`} />
    </Shell>
  )
}
