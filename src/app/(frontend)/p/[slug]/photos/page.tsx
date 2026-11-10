import '../../../photos/photos.css'

import { ImagePlus } from 'lucide-react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { Notice } from '../../../components'
import { pageNumber, PhotoPage } from '../../../photos/PhotoPage'
import { Shell } from '../../../shell/Shell'
import { loadPersonPage } from '../data'
import { PersonHeader } from '../PersonHeader'

/** Every photo this person is tagged in, with a lightbox and "Set as profile photo". */
export default async function PersonPhotosPage({ params, searchParams }: PageProps<'/p/[slug]/photos'>) {
  const { slug } = await params
  const query = await searchParams
  const data = await loadPersonPage(slug, query, '/photos')
  const t = await getTranslations('photos.gallery')
  const { person, viewer, index, base } = data
  const profile = query.profile === 'published' ? t('profileSet') : query.profile === 'pending' ? t('profileProposed') : undefined

  return (
    <Shell viewer={viewer} path={data.here}>
      <Notice message={profile} error={query.error} />
      <PersonHeader data={data} tab="photos" />
      <div className="page-actions">
        <Link className="button secondary" href="/photos/new">
          <ImagePlus aria-hidden="true" />
          {t('upload')}
        </Link>
      </div>
      <PhotoPage
        viewer={viewer}
        index={index}
        personId={person.id}
        page={pageNumber(query.page)}
        path={`${base}/photos`}
        profileFor={{ id: person.id, name: person.displayName }}
        empty={
          <p className="empty">
            {t.rich('noneOf', { name: person.displayName, link: (chunks) => <Link href="/photos/new">{chunks}</Link> })}
          </p>
        }
      />
    </Shell>
  )
}
