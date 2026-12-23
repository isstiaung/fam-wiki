import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import '../../photos/photos.css'

import { categoriesFor } from '@/lib/categories'
import { loadPersonContent } from '@/lib/content'
import { findPhotos } from '@/lib/photos'
import { headings, linkedSlugs, makeResolver, plainText, resolveWikiLinks, type EditorState } from '@/lib/wikiLinks'
import { Notice } from '../../components'
import { PhotoGallery } from '../../photos/PhotoGallery'
import { galleryPhotos } from '../../photos/PhotoPage'
import { Shell } from '../../shell/Shell'
import { ArticleBody } from './ArticleBody'
import { loadPersonPage } from './data'
import { Infobox } from './Infobox'
import { PersonHeader } from './PersonHeader'
import { Timeline } from './sections'

/** Photos shown on the article; the rest are on the Photos tab. */
const PHOTO_PREVIEW = 8

/**
 * `?submitted=` values, each with a thank-you message in person.submitted
 * (and, for an admin's change that went live, `?published=` in person.published).
 */
const SUBMITTED = ['entry', 'article', 'details', 'person'] as const
const isSubmitted = (value: unknown): value is (typeof SUBMITTED)[number] =>
  SUBMITTED.includes(value as (typeof SUBMITTED)[number])

export async function generateMetadata({ params }: PageProps<'/p/[slug]'>) {
  const { slug } = await params
  // The slug starts with the name; the page itself checks access.
  return { title: decodeURIComponent(slug).replace(/-[a-z0-9]{4}$/, '').replace(/-/g, ' ') }
}

export default async function PersonPage({ params, searchParams }: PageProps<'/p/[slug]'>) {
  const { slug } = await params
  const query = await searchParams
  const data = await loadPersonPage(slug, query)
  const t = await getTranslations('person')
  const { viewer, person, index, base, here, photoCount } = data

  const resolve = makeResolver([...index.values()])
  const [content, details, articles, photoPage] = await Promise.all([
    loadPersonContent(viewer, person.id),
    viewer.payload.findByID({ collection: 'people', id: person.id, depth: 0 }),
    viewer.payload.find({
      collection: 'articles',
      where: { _status: { equals: 'published' } },
      pagination: false,
      depth: 0,
      select: { person: true, body: true },
    }),
    photoCount ? findPhotos(viewer.payload, viewer, { personId: person.id, limit: PHOTO_PREVIEW }) : null,
  ])
  const photos = photoPage ? galleryPhotos(photoPage.docs, index, await getTranslations('lib')) : []

  const saved = content.article as unknown as EditorState | null
  // An article saved with nothing in it reads as no article: say so and offer to write one.
  const article = saved?.root && plainText(saved.root).trim() ? resolveWikiLinks(saved, resolve) : null
  const contents = [
    ...headings(article).filter((h) => h.level <= 2),
    ...(photos.length ? [{ id: 'photos', text: t('page.photos'), level: 2 }] : []),
    ...(content.memories.length ? [{ id: 'memories', text: t('page.memories'), level: 2 }] : []),
    ...(content.news.length ? [{ id: 'news', text: t('page.news'), level: 2 }] : []),
  ]
  const linksHere = articles.docs
    .filter((a) => String(a.person) !== person.id && linkedSlugs(a.body as EditorState, resolve).has(person.slug))
    .map((a) => index.get(String(a.person)))
    .filter((p) => p !== undefined)
  const categories = categoriesFor(
    { nativePlace: details.nativePlace, birth: person.birth, isLiving: person.isLiving },
    await getTranslations('lib'),
  )
  const tPhotos = await getTranslations('photos.gallery')
  const submitted = isSubmitted(query.submitted)
    ? t(`submitted.${query.submitted}`)
    : isSubmitted(query.published)
      ? t(`published.${query.published}`)
      : query.queued === 'review' || query.queued === 'held'
        ? t(`queued.${query.queued}`)
        : query.profile === 'published'
      ? tPhotos('profileSet')
      : query.profile === 'pending'
        ? tPhotos('profileProposed')
        : undefined

  return (
    <Shell viewer={viewer} path={here}>
      <Notice message={submitted} error={query.error} />
      <PersonHeader data={data} tab="article" />

      <div className="article-layout">
        <div>
          {contents.length > 1 && (
            <nav className="toc" aria-label={t('page.contents')}>
              <div className="toc-title">{t('page.contents')}</div>
              <ol>
                {contents.map((h) => (
                  <li key={h.id}>
                    <a href={`#${h.id}`}>{h.text}</a>
                  </li>
                ))}
              </ol>
            </nav>
          )}

          {article ? (
            <ArticleBody state={article} />
          ) : (
            <p className="empty">
              {t.rich('page.noArticle', {
                name: person.displayName,
                link: (chunks) => <Link href={`${base}/edit`}>{chunks}</Link>,
              })}
            </p>
          )}

          {photos.length > 0 && (
            <section>
              <h2 className="section-title" id="photos">
                {t('page.photos')}
              </h2>
              <PhotoGallery photos={photos} profileFor={{ id: person.id, name: person.displayName }} back={base} />
              {photoCount > photos.length && (
                <p className="small">
                  <Link href={`${base}/photos`}>{t('page.allPhotos', { count: photoCount })}</Link>
                </p>
              )}
            </section>
          )}

          <section>
            <h2 className="section-title" id="memories">
              {t('page.memories')}
            </h2>
            {content.memories.length ? (
              <Timeline entries={content.memories} back={base} />
            ) : (
              <p className="empty">
                {t.rich('page.noMemories', {
                  link: (chunks) => <Link href={`/add?person=${person.id}`}>{chunks}</Link>,
                })}
              </p>
            )}
          </section>

          {content.news.length > 0 && (
            <section>
              <h2 className="section-title" id="news">
                {t('page.news')}
              </h2>
              <Timeline entries={content.news} back={base} />
            </section>
          )}

          <footer className="categories" aria-label={t('page.categories')}>
            <span className="muted">{t('page.categoriesLabel')}</span>
            {categories.map((c) => (
              <Link key={c.slug} href={`/category/${c.slug}`}>
                {c.title}
              </Link>
            ))}
          </footer>
          {linksHere.length > 0 && (
            <p className="small muted" style={{ marginTop: 10 }}>
              {t.rich('page.mentionedIn', {
                people: () =>
                  linksHere.map((p, i) => (
                    <React.Fragment key={p.id}>
                      {i > 0 && (i === linksHere.length - 1 ? t('page.listLastSeparator') : t('page.listSeparator'))}
                      <Link href={`/p/${p.slug}`}>{p.displayName}</Link>
                    </React.Fragment>
                  )),
              })}
            </p>
          )}
        </div>

        <Infobox data={data} details={details} />
      </div>
    </Shell>
  )
}
