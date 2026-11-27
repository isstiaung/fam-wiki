import { diffWords } from 'diff'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDateTime } from '@/lib/dates'
import { mergeLogs } from '@/lib/merge/apply'
import { notRestored } from '@/lib/moderation'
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
  user && typeof user === 'object' && (user as User).name ? (user as User).name! : undefined

/**
 * The article's history: every published edit (and, for admins, edits still
 * waiting for review), with a word-by-word comparison against the edit before.
 */
export default async function HistoryPage({ params, searchParams }: PageProps<'/p/[slug]/history'>) {
  const { slug } = await params
  const query = await searchParams
  const data = await loadPersonPage(slug, query, '/history')
  const t = await getTranslations('editor.history')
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
          // Skip the copy saved when an edit was rejected: nothing changed.
          where: { and: [{ parent: { equals: article.id } }, notRestored] },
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
            by: authorName(version.submittedBy) ?? t('someone'),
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
  // Copies of this person merged into the page (src/lib/merge).
  const merges = (await mergeLogs(viewer.payload)).filter((log) => log.status === 'done' && log.kept.id === Number(person.id))
  const tMerge = await getTranslations('merge.history')

  return (
    <Shell viewer={viewer} path={data.here}>
      <PersonHeader data={data} tab="history" />

      {!article || revisions.length === 0 ? (
        <p className="empty">
          {t.rich('noArticle', {
            name: person.displayName,
            link: (chunks) => <Link href={`${base}/edit`}>{chunks}</Link>,
          })}
        </p>
      ) : (
        <>
          {compared && (
            <section aria-label={t('comparison')} style={{ marginBottom: 32 }}>
              <h2 className="section-title" style={{ marginTop: 0 }}>
                {before ? t('whatChanged') : t('firstVersion')}
              </h2>
              <p className="muted small">
                {before
                  ? t('editByCompared', {
                      by: compared.by,
                      at: formatDateTime(compared.at),
                      beforeBy: before.by,
                      beforeAt: formatDateTime(before.at),
                    })
                  : t('editBy', { by: compared.by, at: formatDateTime(compared.at) })}{' '}
                <Link href={`${base}/history`}>{t('close')}</Link>
              </p>
              <div className="diff">
                {changes.length === 0 || changes.every((c) => !c.added && !c.removed) ? (
                  <span className="muted">
                    {compared.text ? t('formattingOnly') : t('noText')}
                  </span>
                ) : (
                  changes.map((c, i) =>
                    c.added ? <ins key={i}>{c.value}</ins> : c.removed ? <del key={i}>{c.value}</del> : <span key={i}>{c.value}</span>,
                  )
                )}
              </div>
            </section>
          )}

          <ol className="history" aria-label={t('edits')}>
            {revisions.map((r, i) => (
              <li key={r.id}>
                <span>{formatDateTime(r.at)}</span>
                <span className="muted">{r.by}</span>
                <span className="status">
                  {!r.published ? t('waitingForReview') : r === current ? t('currentVersion') : t('earlierVersion')}
                </span>
                <Link href={`${base}/history?diff=${r.id}`} aria-current={r.id === compared?.id ? 'true' : undefined}>
                  {i === revisions.length - 1 ? t('showFirstVersion') : t('compareWithPrevious')}
                </Link>
              </li>
            ))}
          </ol>
        </>
      )}

      {merges.length > 0 && (
        <section>
          <h2 className="section-title">{tMerge('heading')}</h2>
          <ul className="history">
            {merges.map((log) => (
              <li key={log.id}>
                <span>{tMerge('item', { removed: log.removed.name, at: formatDateTime(log.at) })}</span>
                <span className="muted">{log.by.name}</span>
                {isAdmin && <Link href={`/people/merge/${log.id}`}>{tMerge('details')}</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  )
}
