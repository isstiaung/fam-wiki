'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React, { useState } from 'react'

import { saveArticle } from '../../../actions'

// BlockNote needs the browser; until it loads (or without JavaScript) the
// form still submits the article unchanged.
const BlockEditor = dynamic(() => import('./BlockEditor'), {
  ssr: false,
  loading: function EditorLoading() {
    const t = useTranslations('editor.edit')
    return <p className="muted">{t('loading')}</p>
  },
})

export function ArticleEditorForm({
  personId,
  initialMarkdown,
  cancelHref,
}: {
  personId: string
  initialMarkdown: string
  cancelHref: string
}) {
  const t = useTranslations('editor.edit')
  // Kept in step with the editor, so the form always submits what's on screen.
  const [markdown, setMarkdown] = useState(initialMarkdown)

  return (
    <form action={saveArticle} className="stack wide">
      <input type="hidden" name="person" value={personId} />
      <input type="hidden" name="markdown" value={markdown} />
      <p className="muted small editor-help">{t('help')}</p>
      <div className="editor-frame">
        <BlockEditor initialMarkdown={initialMarkdown} onChange={setMarkdown} />
      </div>
      <div className="form-actions">
        <button type="submit" className="button">
          {t('sendForReview')}
        </button>
        <Link href={cancelHref}>{t('cancel')}</Link>
      </div>
    </form>
  )
}
