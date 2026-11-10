import { convertLexicalToMarkdown, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { heldForReview, pendingEditByOther } from '@/lib/moderation'
import { currentPath, requireViewer } from '@/lib/viewer'
import config from '@/payload.config'
import { HeldNotice, Notice } from '../../../components'
import { Shell } from '../../../shell/Shell'
import { ArticleEditorForm } from './ArticleEditorForm'

/** Edit a person's shared article in a block editor; stored as Lexical rich text. */
export default async function EditArticlePage({ params, searchParams }: PageProps<'/p/[slug]/edit'>) {
  const { slug } = await params
  const query = await searchParams
  const path = `/p/${slug}/edit`
  const viewer = await requireViewer(currentPath(path, query))
  const t = await getTranslations('editor.edit')

  const person = [...(await loadPeopleIndex(viewer.payload)).values()].find((p) => p.slug === slug)
  if (!person) notFound()

  // Start from the latest version, including any pending edit.
  const existing = await viewer.payload.find({
    collection: 'articles',
    where: { person: { equals: person.id } },
    draft: true,
    limit: 1,
    depth: 0,
  })
  const article = existing.docs[0]
  // Someone else's change is waiting: don't show it, and don't let it be overwritten.
  const blocked = await pendingEditByOther(viewer.payload, 'articles', article?.id, viewer.user)
  if (blocked) {
    return (
      <Shell viewer={viewer} path={currentPath(path, query)}>
        <h1 className="page-title">{t('title', { name: person.displayName })}</h1>
        <p className="notice pending">{t('pendingByOther', { who: blocked.name || t('someone') })}</p>
        <p>
          <Link href={`/p/${slug}`}>{t('backToPage', { name: person.displayName })}</Link>
        </p>
      </Shell>
    )
  }
  // An admin publishes straight away, unless a change is already waiting (see heldForReview).
  const admin = viewer.role === 'admin'
  const held = admin ? await heldForReview(viewer.payload, 'articles', article?.id, viewer.user) : undefined
  const editorConfig = await editorConfigFactory.default({ config: await config })
  const markdown = article?.body
    ? convertLexicalToMarkdown({ data: article.body as SerializedEditorState, editorConfig })
    : ''

  return (
    <Shell viewer={viewer} path={currentPath(path, query)}>
      <nav className="breadcrumbs" aria-label={t('breadcrumb')}>
        <Link href="/people">{t('everyone')}</Link> / <Link href={`/p/${slug}`}>{person.displayName}</Link> /{' '}
        {t('editArticle')}
      </nav>
      <h1 className="page-title" style={{ marginBottom: 18 }}>
        {t('title', { name: person.displayName })}
      </h1>
      <Notice error={query.error} />
      {held ? (
        <HeldNotice who={held.name} />
      ) : (
        article && article._status !== 'published' && <p className="notice pending">{t('pendingEdit')}</p>
      )}
      <ArticleEditorForm
        personId={person.id}
        initialMarkdown={markdown}
        cancelHref={`/p/${slug}`}
        canPublish={admin && !held}
      />
    </Shell>
  )
}
