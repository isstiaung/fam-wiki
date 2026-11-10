import '../../../forms.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { heldForReview, pendingEditByOther } from '@/lib/moderation'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar, HeldNotice, Notice } from '../../../components'
import { FileInput } from '../../../FileInput'
import { PersonFields } from '../../../PersonFields'
import { PublishChoice } from '../../../PublishChoice'
import { Shell } from '../../../shell/Shell'
import { proposePersonEdit } from '../../../treeActions'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('forms.details')
  return { title: t('metaTitle') }
}

/** Propose changes to someone's details. */
export default async function PersonDetailsPage({ params, searchParams }: PageProps<'/p/[slug]/details'>) {
  const { slug } = await params
  const query = await searchParams
  const t = await getTranslations('forms.details')
  const tc = await getTranslations('common')
  const path = `/p/${slug}/details`
  const viewer = await requireViewer(currentPath(path, query))

  // Only people already in the tree; then start from their latest version,
  // including any pending edit.
  const summary = [...(await loadPeopleIndex(viewer.payload)).values()].find((p) => p.slug === slug)
  if (!summary) notFound()
  const found = await viewer.payload.find({
    collection: 'people',
    where: { slug: { equals: slug } },
    draft: true,
    limit: 1,
    depth: 0,
  })
  const person = found.docs[0]
  if (!person) notFound()

  // Someone else's change is waiting: don't show it, and don't let it be overwritten.
  const blocked = await pendingEditByOther(viewer.payload, 'people', person.id, viewer.user)
  if (blocked) {
    return (
      <Shell viewer={viewer} path={currentPath(path, query)}>
        <h1 className="page-title">{t('heading', { name: summary.displayName })}</h1>
        <p className="notice pending">{t('pendingByOther', { who: blocked.name || tc('someone') })}</p>
        <p>
          <Link href={`/p/${slug}`}>{t('backToPage', { name: summary.displayName })}</Link>
        </p>
      </Shell>
    )
  }

  // An admin publishes straight away, unless a change is already waiting (see heldForReview).
  const admin = viewer.role === 'admin'
  const held = admin ? await heldForReview(viewer.payload, 'people', person.id, viewer.user) : undefined

  return (
    <Shell viewer={viewer} path={currentPath(path, query)}>
      <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
        <Link href="/people">{tc('everyone')}</Link> / <Link href={`/p/${slug}`}>{summary.displayName}</Link> /{' '}
        {t('breadcrumb')}
      </nav>
      <h1 className="page-title">{t('heading', { name: person.displayName })}</h1>
      <p className="lede form-intro">{admin ? t('introAdmin') : t('intro')}</p>
      <Notice error={query.error} />
      {held ? (
        <HeldNotice who={held.name} />
      ) : (
        person._status !== 'published' && <p className="notice pending">{t('pendingEdit')}</p>
      )}

      <div className="form-layout">
        <form action={proposePersonEdit} className="form" encType="multipart/form-data">
          <input type="hidden" name="person" value={person.id} />

          <section className="form-section" id="photo">
            <h2>{t('photoSection')}</h2>
            <div className="photo-field">
              <Avatar name={summary.displayName} photoUrl={summary.photoUrl} />
              <label>
                <span>
                  {t('photo')} <span className="optional">{tc('optional')}</span>
                </span>
                <span className="hint">{summary.photoUrl ? t('replacePhoto') : t('newPhoto')}</span>
                <FileInput name="photo" accept="image/*" />
              </label>
            </div>
          </section>

          <PersonFields person={person} full />

          <PublishChoice canPublish={admin && !held} cancelHref={`/p/${slug}`} />
        </form>

        <aside className="form-aside" aria-label={tc('tips')}>
          <h2>{t('tipWhoSeesTitle')}</h2>
          <p>{t('tipWhoSees')}</p>
          <h2>{t('tipStoryTitle')}</h2>
          <p>
            {t.rich('tipStory', {
              article: (chunks) => <Link href={`/p/${slug}/edit`}>{chunks}</Link>,
              memory: (chunks) => <Link href={`/add?person=${person.id}`}>{chunks}</Link>,
            })}
          </p>
        </aside>
      </div>
    </Shell>
  )
}
