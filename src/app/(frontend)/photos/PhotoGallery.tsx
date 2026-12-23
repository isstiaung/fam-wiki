'use client'

import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/captions.css'

import { Info, UserRound } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React, { useState } from 'react'
import Lightbox from 'yet-another-react-lightbox'
import Captions from 'yet-another-react-lightbox/plugins/captions'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'

import type { PhotoView } from '@/lib/photos'
import { setProfilePhoto } from './actions'

export type GalleryPhoto = Omit<PhotoView, 'suggestion'> & {
  /** The date, formatted on the server ("c. 1972", "Apr 1968"). */
  when?: string
}

/** Who's in it, where and when, under the caption. */
function Details({ photo }: { photo: GalleryPhoto }) {
  const t = useTranslations('photos.gallery')
  const meta = [photo.when, photo.place].filter(Boolean).join(' · ')
  return (
    <span className="lightbox-details">
      {meta && <span className="lightbox-meta">{meta}</span>}
      {photo.people.length > 0 && (
        <span>
          {t('with')}{' '}
          {photo.people.map((p, i) => (
            <React.Fragment key={p.id}>
              {i > 0 && ', '}
              <Link href={`/p/${p.slug}`}>{p.name}</Link>
            </React.Fragment>
          ))}
        </span>
      )}
      {photo.pending && <span className="entry-pending">{t('pending')}</span>}
    </span>
  )
}

/**
 * A grid of small thumbnails that opens a lightbox (yet-another-react-lightbox)
 * with the photo big, its caption, date, place and who's in it. On a person's
 * page, `profileFor` adds "Set as profile photo".
 */
export function PhotoGallery({
  photos,
  profileFor,
  back,
}: {
  photos: GalleryPhoto[]
  profileFor?: { id: string; name: string }
  back: string
}) {
  const t = useTranslations('photos.gallery')
  const [open, setOpen] = useState(-1)
  const current = photos[open]

  return (
    <>
      <ul className="photo-grid">
        {photos.map((photo, i) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setOpen(i)}
              aria-label={photo.caption ? t('openCaptioned', { caption: photo.caption }) : t('open', { n: i + 1 })}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private files served by Payload */}
              <img src={photo.thumbUrl} alt="" loading="lazy" decoding="async" />
              {photo.pending && <span className="photo-pending">{t('pending')}</span>}
            </button>
          </li>
        ))}
      </ul>

      <Lightbox
        open={open >= 0}
        index={Math.max(open, 0)}
        close={() => setOpen(-1)}
        on={{ view: ({ index }) => setOpen(index) }}
        plugins={[Captions, Zoom]}
        captions={{ descriptionTextAlign: 'start', descriptionMaxLines: 4 }}
        carousel={{ finite: photos.length < 3 }}
        // Quicker than the library's 500ms: a photo slides in with a strong
        // ease-out (moving at once, settling gently), and the lightbox fades
        // in 200ms. It drops all of this itself for prefers-reduced-motion.
        animation={{
          fade: 200,
          swipe: 350,
          navigation: 280,
          easing: { fade: 'ease', swipe: 'cubic-bezier(0.23, 1, 0.32, 1)', navigation: 'cubic-bezier(0.23, 1, 0.32, 1)' },
        }}
        labels={{
          Previous: t('previous'),
          Next: t('next'),
          Close: t('close'),
          Lightbox: t('lightbox'),
          'Photo gallery': t('photoGallery'),
          Slide: t('slide'),
          Carousel: t('carousel'),
          // The lightbox fills in {index} and {total} itself.
          '{index} of {total}': t.raw('indexOfTotal') as string,
          Caption: t('caption'),
          'Zoom in': t('zoomIn'),
          'Zoom out': t('zoomOut'),
        }}
        slides={photos.map((photo) => ({
          src: photo.url,
          alt: photo.caption ?? '',
          width: photo.width,
          height: photo.height,
          title: photo.caption,
          description: <Details photo={photo} />,
        }))}
        toolbar={{
          buttons: [
            current && (
              <Link key="details" href={`/photos/${current.id}`} className="yarl__button" title={t('details')} aria-label={t('details')}>
                <Info aria-hidden="true" className="yarl__icon" />
              </Link>
            ),
            profileFor && current && !current.pending && (
              <form key="profile" action={setProfilePhoto} className="lightbox-profile">
                <input type="hidden" name="person" value={profileFor.id} />
                <input type="hidden" name="photo" value={current.id} />
                <input type="hidden" name="back" value={back} />
                <button
                  type="submit"
                  className="yarl__button"
                  title={t('setProfile', { name: profileFor.name })}
                  aria-label={t('setProfile', { name: profileFor.name })}
                >
                  <UserRound aria-hidden="true" className="yarl__icon" />
                  <span className="lightbox-button-text">{t('setProfileShort')}</span>
                </button>
              </form>
            ),
            'close',
          ],
        }}
      />
    </>
  )
}
