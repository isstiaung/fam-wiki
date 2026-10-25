import { diffWords } from 'diff'
import Link from 'next/link'
import React from 'react'

import { formatDateTime } from '@/lib/dates'
import type { User } from '@/payload-types'
import { Shell } from '../../../shell/Shell'
import { loadPersonPage } from '../data'
import { PersonHeader } from '../PersonHeader'

interface Revision {
  id: string
  at: string
  by: string
  published: boolean
  text: string
}

const authorName = (user: unknown) =>
  user && typeof user === 'object' && (user as User).name ? (user as User).name! : 'Someone'

/**
 * The article's history: every published edit (and, for admins, edits still
 * waiting for review), with a word-by-word comparison against the edit before.
 */
export default async function HistoryPage({ params, searchParams }: PageProps<'/p/[slug]/history'>) {
  const { slug } = await params
  const query = await searchParams
  const data = await loadPersonPage(slug, query, '/history')
  const { viewer, person, base } = data
  const isAdmin = viewer.role === 'admin'

  const article = (
    await viewer.payload.find({
      collection: 'articles',
      where: { person: { equals: person.id } },
      limit: 1,
      depth: 0,
    })
  ).docs[0]

  const revisions: Revision[] = article
    ? (
        await viewer.payload.findVersions({
          collection: 'articles',
          where: { parent: { equals: article.id } },
          sort: '-createdAt',
          pagination: false,
          depth: 1,
        })
      ).docs
        .map((v) => {
          const version = v.version as unknown as { _status?: string; searchText?: string | null; submittedBy?: unknown }
          return {
            id: String(v.id),
            at: v.createdAt,
            by: authorName(version.submittedBy),
            published: version._status === 'published',
            text: version.searchText ?? '',
          }
        })
        // Members see only what was published; pending edits are for admins.
        .filter((r) => isAdmin || r.published)
    : []

  const selected = typeof query.diff === 'string' ? revisions.findIndex((r) => r.id === query.diff) : -1
  const compared = selected >= 0 ? revisions[selected] : undefined
  const before = selected >= 0 ? revisions[selected + 1] : undefined
  const changes = compared ? diffWords(before?.text ?? '', compared.text) : []
  const current = revisions.find((r) => r.published)

  return (
    <Shell viewer={viewer} path={data.here}>
      <PersonHeader data={data} tab="history" />

      {!article || revisions.length === 0 ? (
        <p className="empty">
          There’s no article about {person.displayName} yet, so there’s no history.{' '}
          <Link href={`${base}/edit`}>Start their article</Link>.
        </p>
      ) : (
        <>
          {compared && (
            <section aria-label="Comparison" style={{ marginBottom: 32 }}>
              <h2 className="section-title" style={{ marginTop: 0 }}>
                {before ? 'What changed' : 'First version'}
              </h2>
              <p className="muted small">
                Edit by {compared.by}, {formatDateTime(compared.at)}
                {before ? `, compared with the edit by ${before.by} on ${formatDateTime(before.at)}` : ''}.{' '}
                <Link href={`${base}/history`}>Close</Link>
              </p>
              <div className="diff">
                {changes.length === 0 || changes.every((c) => !c.added && !c.removed) ? (
                  <span className="muted">
                    {compared.text ? 'No change to the text (formatting only).' : 'No text was recorded for this version.'}
                  </span>
                ) : (
                  changes.map((c, i) =>
                    c.added ? <ins key={i}>{c.value}</ins> : c.removed ? <del key={i}>{c.value}</del> : <span key={i}>{c.value}</span>,
                  )
                )}
              </div>
            </section>
          )}

          <ol className="history" aria-label="Edits, newest first">
            {revisions.map((r, i) => (
              <li key={r.id}>
                <span>{formatDateTime(r.at)}</span>
                <span className="muted">{r.by}</span>
                <span className="status">
                  {!r.published ? 'Waiting for review' : r === current ? 'Current version' : 'Earlier version'}
                </span>
                <Link href={`${base}/history?diff=${r.id}`} aria-current={r.id === compared?.id ? 'true' : undefined}>
                  {i === revisions.length - 1 ? 'Show first version' : 'Compare with previous'}
                </Link>
              </li>
            ))}
          </ol>
        </>
      )}
    </Shell>
  )
}
