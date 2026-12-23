import '../../../forms.css'
import '../merge.css'

import { convertLexicalToPlaintext } from '@payloadcms/richtext-lexical/plaintext'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDateTime } from '@/lib/dates'
import { mergeLog, mergeView } from '@/lib/merge/apply'
import { fieldValue, MERGE_FIELDS, type MergeField, type MergePerson } from '@/lib/merge/plan'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice } from '../../../components'
import { Shell } from '../../../shell/Shell'
import { SubmitButton } from '../../../tell/SubmitButton'
import { undoPeopleMerge } from '../actions'
import { FieldValue } from '../values'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('merge.log')
  return { title: t('metaTitle') }
}

/**
 * The record of one merge (admins): who was merged into whom, what moved,
 * the duplicate's details as they were, and Undo.
 */
export default async function MergeLogPage({ params, searchParams }: PageProps<'/people/merge/[id]'>) {
  const { id } = await params
  const query = await searchParams
  const path = currentPath(`/people/merge/${id}`, query)
  const viewer = await requireViewer(path)
  if (viewer.role !== 'admin') notFound()
  const log = await mergeLog(viewer.payload, id)
  if (!log) notFound()
  // MERGE in src/lib/merge/apply.ts: still running, stopped part-way, done, being undone, undone.
  const view = mergeView(log)
  const t = await getTranslations('merge')
  const tc = await getTranslations('common')
  const names = { kept: log.kept.name, removed: log.removed.name }

  const keptStep = log.steps.find((s) => s.op === 'update' && s.collection === 'people' && s.id === log.kept.id)
  const changed = keptStep?.op === 'update' ? Object.keys(keptStep.after).filter((f): f is MergeField => (MERGE_FIELDS as readonly string[]).includes(f)) : []
  const before = keptStep?.op === 'update' ? keptStep.before : {}
  const after = keptStep?.op === 'update' ? keptStep.after : {}
  const removed = { id: log.removed.id, ...log.removedDoc } as unknown as MergePerson
  const photos = new Map<number, string>()

  const removedArticle = log.steps.find((s) => s.op === 'delete' && s.collection === 'articles')
  const articleText =
    removedArticle?.op === 'delete' && removedArticle.doc.body
      ? convertLexicalToPlaintext({ data: removedArticle.doc.body as SerializedEditorState })
      : ''
  const recorded = MERGE_FIELDS.filter((f) => fieldValue(f, removed) != null && !(f === 'gender' && removed.gender === 'unknown'))
  const nicknames = (removed.nicknames ?? []).map((n) => n.name)
  const value = (field: MergeField, doc: Record<string, unknown>) => fieldValue(field, { id: 0, givenName: '', ...doc } as MergePerson)
  const names_ = (list: unknown) => ((list as { name: string }[] | null) ?? []).map((n) => n.name).join(', ')

  return (
    <Shell viewer={viewer} path={path}>
      <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
        <Link href="/people/merge">{t('breadcrumb')}</Link> / {t('log.breadcrumb')}
      </nav>
      <h1 className="page-title">{t('log.title', names)}</h1>
      <p className="muted small">
        {t('log.meta', { at: formatDateTime(log.at), by: log.by.name })} ·{' '}
        <span className={`merge-badge${log.status === 'done' ? ' ok' : ''}`}>{t(`log.${log.status}`)}</span>
      </p>
      <Notice error={query.error} />
      {(log.status === 'running' || log.status === 'undoing') && (
        <p className={`notice ${view.stuck ? 'error' : 'pending'}`} role="status">
          {log.status === 'running'
            ? t(view.stuck ? 'log.runningStuck' : 'log.runningBusy')
            : view.stuck
              ? t('log.undoingStuck', { error: log.undoing?.error || 'none' })
              : t('log.undoingBusy')}
        </p>
      )}

      <div className="merge-record">
        {log.undone && (
          <p className="notice">
            {t.rich('log.undoneOn', {
              at: formatDateTime(log.undone.at),
              by: log.undone.by.name,
              removed: log.removed.name,
              link: (chunks) => <Link href={`/p/${log.undone!.slug}`}>{chunks}</Link>,
            })}{' '}
            {log.undone.skipped > 0 && t('log.skipped', { count: log.undone.skipped })}{' '}
            {(log.undone.photosGone ?? 0) > 0 && t('log.photoGone', { count: log.undone.photosGone ?? 0 })}
          </p>
        )}

        <section>
          <h2 className="section-title">{t('log.moved')}</h2>
          <ul className="merge-moves">
            <li>{t('log.linksMoved', { count: log.counts.parentLinks, dropped: log.counts.droppedLinks })}</li>
            <li>{t('log.partnershipsMoved', { count: log.counts.partnerships, dropped: log.counts.droppedPartnerships })}</li>
            <li>{t('log.entriesMoved', { count: log.counts.entries })}</li>
            <li>{t('log.messagesMoved', { count: log.counts.messages })}</li>
            <li>{t('log.accountsMoved', { count: log.counts.accounts })}</li>
            <li>{t('log.submissionsMoved', { count: log.counts.submissions })}</li>
            <li>{t('log.article', { ...names, choice: log.article ?? 'none' })}</li>
          </ul>
          {log.status === 'done' && (
            <p>
              <Link href={`/p/${log.kept.slug}`}>{t('log.viewKept', { name: log.kept.name })}</Link>
            </p>
          )}
        </section>

        <section>
          <h2 className="section-title">{t('log.changed', names)}</h2>
          {changed.length === 0 && !('nicknames' in after) ? (
            <p className="muted">{t('log.noChanges', names)}</p>
          ) : (
            <dl>
              {changed.map((field) => (
                <React.Fragment key={field}>
                  <dt>{t(`fields.${field}`)}</dt>
                  <dd>
                    <FieldValue field={field} value={value(field, before)} photos={photos} name={log.kept.name} /> →{' '}
                    <FieldValue field={field} value={value(field, after)} photos={photos} name={log.kept.name} />
                  </dd>
                </React.Fragment>
              ))}
              {'nicknames' in after && (
                <>
                  <dt>{t('fields.nicknames')}</dt>
                  <dd>
                    {names_(before.nicknames) || t('empty')} → {names_(after.nicknames)}
                  </dd>
                </>
              )}
            </dl>
          )}
        </section>

        <section>
          <h2 className="section-title">{t('log.removedDetails', names)}</h2>
          <dl>
            {recorded.map((field) => (
              <React.Fragment key={field}>
                <dt>{t(`fields.${field}`)}</dt>
                <dd>
                  <FieldValue field={field} value={fieldValue(field, removed)} photos={photos} name={log.removed.name} />
                </dd>
              </React.Fragment>
            ))}
            {nicknames.length > 0 && (
              <>
                <dt>{t('fields.nicknames')}</dt>
                <dd>{nicknames.join(', ')}</dd>
              </>
            )}
          </dl>
        </section>

        {articleText && (
          <section>
            <h2 className="section-title">{t('log.removedArticle', names)}</h2>
            <div className="merge-article-text">{articleText}</div>
          </section>
        )}

        {log.warnings.length > 0 && (
          <section>
            <h2 className="section-title">{t('log.warnings')}</h2>
            <ul className="merge-moves">
              {log.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </section>
        )}

        {view.canUndo && (
          <section>
            <h2 className="section-title">{t('log.undoHeading')}</h2>
            <p className="hint">{t('log.undoHint', names)}</p>
            <form action={undoPeopleMerge} className="form-actions">
              <input type="hidden" name="id" value={log.id} />
              <SubmitButton label={t('log.undo')} pendingLabel={t('log.undoing')} />
            </form>
          </section>
        )}
      </div>
    </Shell>
  )
}
