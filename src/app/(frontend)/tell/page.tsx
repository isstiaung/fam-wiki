import '../forms.css'
import './tell.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDateTime } from '@/lib/dates'
import { loadPeopleIndex } from '@/lib/family/load'
import { MAX_INPUT_CHARS, tellEnabled, tellFixtureMode } from '@/lib/tell/proposal'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice } from '../components'
import { FileInput } from '../FileInput'
import { PeoplePicker } from '../PeoplePicker'
import { Shell } from '../shell/Shell'
import { startTelling } from './actions'
import { SubmitButton } from './SubmitButton'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('tell')
  return { title: t('metaTitle') }
}

/** Give Claude notes, a document or a voice note; review what it proposes on the next page. */
export default async function TellPage({ searchParams }: PageProps<'/tell'>) {
  const query = await searchParams
  const t = await getTranslations('tell')
  const tc = await getTranslations('common')
  const viewer = await requireViewer(currentPath('/tell', query))
  if (viewer.role !== 'admin') notFound()

  const [index, voiceNotes, submissions] = await Promise.all([
    loadPeopleIndex(viewer.payload),
    viewer.payload.find({
      collection: 'media',
      where: {
        and: [
          { kind: { in: ['audio', 'video'] } },
          { or: [{ transcriptClean: { exists: true } }, { transcript: { exists: true } }] },
        ],
      },
      sort: '-createdAt',
      limit: 50,
      depth: 0,
      select: { filename: true, createdAt: true, transcript: true, transcriptClean: true },
      overrideAccess: true,
    }),
    viewer.payload.find({
      collection: 'tell-submissions',
      sort: '-createdAt',
      limit: 30,
      depth: 0,
      select: { title: true, status: true, createdAt: true },
      overrideAccess: true,
    }),
  ])
  const people = [...index.values()].map((p) => ({ id: p.id, name: p.displayName, nicknames: p.nicknames }))
  const enabled = tellEnabled()
  const preview = (text?: string | null) => {
    const line = (text ?? '').trim().replace(/\s+/g, ' ')
    return line.length > 60 ? `${line.slice(0, 57)}…` : line
  }

  return (
    <Shell viewer={viewer} path={currentPath('/tell', query)} active="tell">
      <h1 className="page-title">{t('heading')}</h1>
      <p className="lede form-intro">{t('intro')}</p>
      <Notice error={query.error} />
      {!enabled && <p className="notice error">{t('noKey')}</p>}
      {tellFixtureMode() && <p className="notice pending">{t('fixtureMode')}</p>}

      <div className="form-layout">
        <form action={startTelling} className="form" encType="multipart/form-data">
          <fieldset className="tell-fields" disabled={!enabled}>
            <section className="form-section">
              <h2>{t('form.whatDoYouKnow')}</h2>
              <label>
                {t('form.textLabel')}
                <textarea name="text" rows={10} maxLength={MAX_INPUT_CHARS} />
                <span className="hint">{t('form.textHint', { max: MAX_INPUT_CHARS })}</span>
              </label>
              <label>
                <span>
                  {t('form.fileLabel')} <span className="optional">{tc('optional')}</span>
                </span>
                <FileInput name="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" />
                <span className="hint">{t('form.fileHint')}</span>
              </label>
              {voiceNotes.docs.length > 0 && (
                <label>
                  <span>
                    {t('form.voiceNoteLabel')} <span className="optional">{tc('optional')}</span>
                  </span>
                  <select name="voiceNote" defaultValue="">
                    <option value="">{t('form.voiceNoteNone')}</option>
                    {voiceNotes.docs.map((m) => (
                      <option key={m.id} value={m.id}>
                        {`${formatDateTime(m.createdAt)} · ${preview(m.transcriptClean || m.transcript) || m.filename}`}
                      </option>
                    ))}
                  </select>
                  <span className="hint">{t('form.voiceNoteHint')}</span>
                </label>
              )}
            </section>

            <section className="form-section">
              <h2>{t('form.people')}</h2>
              <PeoplePicker name="about" legend={t('form.aboutLegend')} hint={t('form.aboutHint')} people={people} />
              <PeoplePicker
                name="toldBy"
                legend={t('form.toldByLegend')}
                hint={t('form.toldByHint')}
                people={people}
                multiple={false}
              />
            </section>

            <div className="form-actions">
              <SubmitButton label={t('form.submit')} pendingLabel={t('form.reading')} disabled={!enabled} />
            </div>
          </fieldset>
        </form>

        <aside className="form-aside" aria-label={tc('tips')}>
          <h2>{t('form.tipCheckTitle')}</h2>
          <p>{t('form.tipCheck')}</p>
          <h2>{t('form.tipLanguagesTitle')}</h2>
          <p>{t('form.tipLanguages')}</p>
          <h2>{t('form.tipWhatTitle')}</h2>
          <p>{t('form.tipWhat')}</p>
        </aside>
      </div>

      {submissions.docs.length > 0 && (
        <>
          <h2 className="section-title">{t('form.past')}</h2>
          <ul className="tell-past">
            {submissions.docs.map((s) => (
              <li key={s.id}>
                <Link href={`/tell/${s.id}`}>{s.title || t('form.untitled')}</Link>
                <span className={`tell-badge ${s.status}`}>{t(`status.${s.status}`)}</span>
                <time className="muted small">{formatDateTime(s.createdAt)}</time>
              </li>
            ))}
          </ul>
        </>
      )}
    </Shell>
  )
}
