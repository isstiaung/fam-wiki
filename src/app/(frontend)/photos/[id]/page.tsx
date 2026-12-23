import '../photos.css'

import { Tags, UserRound } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatFuzzyDate } from '@/lib/family/format'
import { loadPeopleIndex } from '@/lib/family/load'
import { photoForViewer, toPhotoView } from '@/lib/photos'
import { shorten } from '@/lib/text'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice } from '../../components'
import { Shell } from '../../shell/Shell'
import { setProfilePhoto } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('photos.photo')
  return { title: t('metaTitle') }
}

/** One photo, big, with its caption, date, place and who's in it (search results and links land here). */
export default async function PhotoDetailPage({ params, searchParams }: PageProps<'/photos/[id]'>) {
  const { id } = await params
  const query = await searchParams
  const here = currentPath(`/photos/${id}`, query)
  const viewer = await requireViewer(here)
  if (!/^\d+$/.test(id)) notFound()
  const t = await getTranslations('photos.photo')
  const tg = await getTranslations('photos.gallery')
  const [doc, index] = await Promise.all([photoForViewer(viewer.payload, viewer, id), loadPeopleIndex(viewer.payload)])
  const photo = doc && toPhotoView(doc, index)
  if (!photo) notFound()
  const when = formatFuzzyDate(photo.date, await getTranslations('lib'))
  const profile = query.profile === 'published' ? tg('profileSet') : query.profile === 'pending' ? tg('profileProposed') : undefined

  return (
    <Shell viewer={viewer} path={here} active="photos">
      <nav className="breadcrumbs" aria-label={t('breadcrumb')}>
        <Link href="/photos">{t('photos')}</Link> / {photo.caption ? shorten(photo.caption, 60) : t('untitled')}
      </nav>
      <Notice message={profile} error={query.error} />
      <figure className="photo-detail">
        {/* eslint-disable-next-line @next/next/no-img-element -- private files served by Payload */}
        <img src={photo.url} alt={photo.caption ?? ''} width={photo.width} height={photo.height} />
        <figcaption>
          {photo.pending && <span className="entry-pending">{t('pending')}</span>}
          {photo.caption && <p className="photo-caption">{photo.caption}</p>}
          {(when || photo.place) && <p className="muted">{[when, photo.place].filter(Boolean).join(' · ')}</p>}
          {photo.people.length > 0 ? (
            <p>
              {tg('with')}{' '}
              {photo.people.map((p, i) => (
                <React.Fragment key={p.id}>
                  {i > 0 && ', '}
                  <Link href={`/p/${p.slug}/photos`}>{p.name}</Link>
                </React.Fragment>
              ))}
            </p>
          ) : (
            <p className="muted">{t('nobodyTagged')}</p>
          )}
        </figcaption>
      </figure>

      <div className="page-actions">
        <Link className="button secondary" href={`/photos/tag?photo=${photo.id}`}>
          <Tags aria-hidden="true" />
          {t('editTags')}
        </Link>
        {!photo.pending && photo.people.length > 0 && (
          <form action={setProfilePhoto} className="profile-form">
            <input type="hidden" name="photo" value={photo.id} />
            <input type="hidden" name="back" value={`/photos/${photo.id}`} />
            {photo.people.length === 1 ? (
              <input type="hidden" name="person" value={photo.people[0].id} />
            ) : (
              <select name="person" aria-label={t('whoseProfile')}>
                {photo.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button type="submit" className="button secondary">
              <UserRound aria-hidden="true" />
              {photo.people.length === 1 ? t('setProfileOf', { name: photo.people[0].name }) : t('setProfile')}
            </button>
          </form>
        )}
      </div>
    </Shell>
  )
}
