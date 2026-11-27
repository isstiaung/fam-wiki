'use client'

import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import React, { useState } from 'react'

import { saveArticle } from '../../../actions'
import { PublishChoice } from '../../../PublishChoice'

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
  canPublish,
}: {
  personId: string
  initialMarkdown: string
  cancelHref: string
  canPublish: boolean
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
      <PublishChoice canPublish={canPublish} cancelHref={cancelHref} />
    </form>
  )
}
