import '../../forms.css'
import '../tell.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDateTime } from '@/lib/dates'
import { loadSnapshot, type Applied } from '@/lib/tell/apply'
import { Proposal, tellEnabled, tellFixtureMode } from '@/lib/tell/proposal'
import { initialDecisions } from '@/lib/tell/review'
import { proposalStamp, tellView } from '@/lib/tell/status'
import { transcriptOf } from '@/lib/tell/submit'
import { isAudioOrVideo } from '@/lib/transcribe'
import { currentPath, requireViewer } from '@/lib/viewer'
import type { Person } from '@/payload-types'
import { Notice } from '../../components'
import { Shell } from '../../shell/Shell'
import { readAgain, recoverApply, undoSubmission } from '../actions'
import { SubmitButton } from '../SubmitButton'
import { TellReview } from '../TellReview'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('tell.submission')
  return { title: t('metaTitle') }
}

/**
 * One submission, in whichever state it's in (TELL in src/lib/tell/status.ts):
 * reading, failed, ready for review, being applied, applied, being undone or
 * undone; and, for a request that stopped part-way, the way on.
 */
export default async function TellSubmissionPage({ params, searchParams }: PageProps<'/tell/[id]'>) {
  const { id } = await params
  const query = await searchParams
  const t = await getTranslations('tell')
  const tc = await getTranslations('common')
  const path = currentPath(`/tell/${id}`, query)
  const viewer = await requireViewer(path)
  if (viewer.role !== 'admin' || !/^\d+$/.test(id)) notFound()

  const submission = await viewer.payload
    .findByID({ collection: 'tell-submissions', id: Number(id), depth: 1, overrideAccess: true })
    .catch((): null => null)
  if (!submission) notFound()

  const source = typeof submission.source === 'object' ? submission.source : null
  const about = (submission.about ?? []).filter((p): p is Person => typeof p === 'object')
  const toldBy = typeof submission.toldBy === 'object' ? submission.toldBy : null
  const proposal = Proposal.safeParse(submission.proposal)
  const view = tellView(submission)
  const ready = view.actions.includes('review') && proposal.success
  const family = ready ? await loadSnapshot(viewer.payload) : null
  const applied = submission.applied as unknown as Applied | null

  const readAgainForm = (
    <form action={readAgain} className="form-actions">
      <input type="hidden" name="id" value={submission.id} />
      <SubmitButton label={t('submission.readAgain')} pendingLabel={t('form.reading')} disabled={!tellEnabled()} />
    </form>
  )

  return (
    <Shell viewer={viewer} path={path} active="tell">
      <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
        <Link href="/tell">{t('heading')}</Link> / {t('submission.breadcrumb')}
      </nav>
      <h1 className="page-title">{submission.title || t('form.untitled')}</h1>
      <p className="muted small">
        {formatDateTime(submission.createdAt)} · <span className={`tell-badge ${submission.status}`}>{t(`status.${submission.status}`)}</span>
      </p>
      <Notice error={query.error} />
      {tellFixtureMode() && <p className="notice pending">{t('fixtureMode')}</p>}

      <details className="tell-source">
        <summary>{t('submission.source')}</summary>
        {about.length > 0 && <p className="small">{t('submission.about', { names: about.map((p) => p.displayName).join(', ') })}</p>}
        {toldBy && <p className="small">{t('submission.toldBy', { name: toldBy.displayName ?? toldBy.givenName })}</p>}
        {source && (
          <p className="small">
            <a href={source.url ?? '#'} target="_blank" rel="noreferrer">
              {t('submission.sourceFile', { name: source.filename ?? String(source.id) })}
            </a>
          </p>
        )}
        {submission.text && <div className="tell-source-text">{submission.text}</div>}
        {source && isAudioOrVideo(source.mimeType) && <div className="tell-source-text">{transcriptOf(source)}</div>}
      </details>

      {submission.status === 'reading' && (
        <>
          <p className="notice pending">{view.stuck ? t('submission.readingStopped') : t('submission.stillReading')}</p>
          {view.actions.includes('readAgain') && readAgainForm}
        </>
      )}
      {submission.status === 'applying' && (
        <>
          <p className={`notice ${view.stuck ? 'error' : 'pending'}`} role="status">
            {view.stuck ? t('submission.applyStopped') : t('submission.applying')}
          </p>
          {view.stuck && submission.error && <p className="notice error">{submission.error}</p>}
          {view.actions.includes('recover') && (
            <form action={recoverApply} className="form-actions">
              <input type="hidden" name="id" value={submission.id} />
              <SubmitButton label={t('submission.recover')} pendingLabel={t('submission.recover')} />
            </form>
          )}
        </>
      )}
      {submission.status === 'undoing' && (
        <>
          <p className={`notice ${view.stuck ? 'error' : 'pending'}`} role="status">
            {view.stuck ? t('submission.undoStopped') : t('submission.undoing')}
          </p>
          {view.actions.includes('finishUndo') && (
            <form action={undoSubmission} className="form-actions">
              <input type="hidden" name="id" value={submission.id} />
              <SubmitButton label={t('submission.finishUndo')} pendingLabel={t('submission.finishUndo')} />
            </form>
          )}
        </>
      )}
      {submission.status === 'failed' && (
        <>
          <p className="notice error">{submission.error}</p>
          {readAgainForm}
        </>
      )}
      {view.actions.includes('review') && !proposal.success && (
        <>
          <p className="notice error">{t('submission.unreadableProposal')}</p>
          {readAgainForm}
        </>
      )}
      {ready && family && (
        <TellReview
          id={submission.id}
          proposal={proposal.data}
          family={family}
          initial={initialDecisions(proposal.data, family)}
          hasSource={Boolean(source)}
          stamp={proposalStamp(submission.proposal)}
        />
      )}
      {submission.status === 'applied' && applied && (
        <section className="tell-done" role="status">
          <h2>{t('submission.appliedTitle')}</h2>
          <ul>
            {(Object.keys(applied.counts) as (keyof Applied['counts'])[])
              .filter((key) => applied.counts[key] > 0)
              .map((key) => (
                <li key={key}>{t(`submission.counts.${key}`, { count: applied.counts[key] })}</li>
              ))}
          </ul>
          <form action={undoSubmission}>
            <input type="hidden" name="id" value={submission.id} />
            <button type="submit" className="button secondary">
              {t('submission.undo')}
            </button>
          </form>
        </section>
      )}
      {submission.status === 'undone' && <p className="notice">{t('submission.undone')}</p>}
      {submission.status === 'undone' && submission.error && <p className="notice pending">{submission.error}</p>}
    </Shell>
  )
}
