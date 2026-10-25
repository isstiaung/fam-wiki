import { convertLexicalToMarkdown, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import config from '@/payload.config'
import { saveArticle } from '../../../actions'
import { Notice, TopBar } from '../../../components'

/**
 * Edit a person's shared article. A plain Markdown box for now (the UI pass
 * will bring a proper editor); stored as Lexical rich text.
 */
export default async function EditArticlePage({ params, searchParams }: PageProps<'/p/[slug]/edit'>) {
  const { slug } = await params
  const query = await searchParams
  const path = `/p/${slug}/edit`
  const viewer = await requireViewer(currentPath(path, query))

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
  const editorConfig = await editorConfigFactory.default({ config: await config })
  const markdown = article?.body
    ? convertLexicalToMarkdown({ data: article.body as SerializedEditorState, editorConfig })
    : ''

  return (
    <>
      <TopBar language={viewer.language} path={currentPath(path, query)} />
      <h1>About {person.displayName}</h1>
      <Notice error={query.error} />
      {article && article._status !== 'published' && (
        <p className="notice">There’s an edit waiting for review — you’re editing on top of it.</p>
      )}
      <form action={saveArticle} className="stack wide">
        <input type="hidden" name="person" value={person.id} />
        <label>
          Write in plain text. Use # for headings, **bold**, *italics* and - for lists.
          <textarea name="markdown" rows={20} defaultValue={markdown} />
        </label>
        <div>
          <button type="submit">Send for review</button>{' '}
          <Link href={`/p/${slug}`}>Cancel</Link>
        </div>
      </form>
    </>
  )
}
