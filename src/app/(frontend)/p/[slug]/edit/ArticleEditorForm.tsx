'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import React, { useState } from 'react'

import { saveArticle } from '../../../actions'

// BlockNote needs the browser; until it loads (or without JavaScript) the
// form still submits the article unchanged.
const BlockEditor = dynamic(() => import('./BlockEditor'), {
  ssr: false,
  loading: () => <p className="muted">Loading the editor…</p>,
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
  // Kept in step with the editor, so the form always submits what's on screen.
  const [markdown, setMarkdown] = useState(initialMarkdown)

  return (
    <form action={saveArticle} className="stack wide">
      <input type="hidden" name="person" value={personId} />
      <input type="hidden" name="markdown" value={markdown} />
      <p className="muted small editor-help">Type / for headings, lists and quotes. Type @ to link a relative.</p>
      <div className="editor-frame">
        <BlockEditor initialMarkdown={initialMarkdown} onChange={setMarkdown} />
      </div>
      <div className="form-actions">
        <button type="submit" className="button">
          Send for review
        </button>
        <Link href={cancelHref}>Cancel</Link>
      </div>
    </form>
  )
}
