import '../forms.css'

import { Paperclip } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { DIRECT_UPLOAD_MAX } from '@/lib/uploadRules'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { submitEntry } from '../actions'
import { Notice } from '../components'
import { MediaFiles } from '../MediaFiles'
import { PeoplePicker } from '../PeoplePicker'
import { PublishChoice } from '../PublishChoice'
import { Shell } from '../shell/Shell'
import { WhoseMemory } from '../WhoseMemory'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('forms.add')
  return { title: t('metaTitle') }
}

/** Add a memory or news, for yourself or on behalf of someone (e.g. Paati via WhatsApp). */
export default async function AddPage({ searchParams }: PageProps<'/add'>) {
  const query = await searchParams
  const t = await getTranslations('forms.add')
  const tc = await getTranslations('common')
  const viewer = await requireViewer(currentPath('/add', query))
  const [index, graph] = await Promise.all([loadPeopleIndex(viewer.payload), viewerGraph(viewer)])
  const people = [...index.values()]
  const labels = shortLabels(viewer, graph, index.keys(), await getTranslations('lib'))
  const pickerPeople = people.map((p) => ({ id: p.id, name: p.displayName, nicknames: p.nicknames, label: labels.get(p.id) }))
  const preselected = typeof query.person === 'string' ? query.person : undefined
  const about = preselected ? index.get(preselected) : undefined
  // Where to come back to on a validation error, keeping shared files and text.
  const back = currentPath('/add', { person: preselected, media: query.media, text: query.text })

  // Files shared from another app (see share/route.ts); only the viewer's own.
  const sharedIds = (typeof query.media === 'string' ? query.media : '').split(',').filter((v) => /^\d+$/.test(v)).slice(0, 50)
  const shared = sharedIds.length
    ? (
        await viewer.payload.find({
          collection: 'media',
          where: { and: [{ id: { in: sharedIds } }, { uploadedBy: { equals: viewer.user.id } }] },
          pagination: false,
          depth: 0,
        })
      ).docs
    : []
  const sharedText = typeof query.text === 'string' ? query.text : ''
  const admin = viewer.role === 'admin'

  return (
    <Shell viewer={viewer} path={currentPath('/add', query)} active="add">
      {about && (
        <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
          <Link href="/people">{tc('everyone')}</Link> / <Link href={`/p/${about.slug}`}>{about.displayName}</Link> /{' '}
          {t('breadcrumb')}
        </nav>
      )}
      <h1 className="page-title">{t('heading')}</h1>
      <p className="lede form-intro">
        {admin
          ? about
            ? t('introAboutAdmin', { name: about.displayName })
            : t('introAdmin')
          : about
            ? t('introAbout', { name: about.displayName })
            : t('intro')}
      </p>
      <Notice error={query.error} />

      <div className="form-layout">
        <form action={submitEntry} className="form" encType="multipart/form-data">
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="person" value={preselected ?? ''} />

          <fieldset className="form-section">
            <legend>{t('whatIsIt')}</legend>
            <div className="choices">
              <label className="choice">
                <input type="radio" name="type" value="memory" defaultChecked />
                <span>
                  <strong>{t('memory')}</strong>
                  <span className="hint">{t('memoryHint')}</span>
                </span>
              </label>
              <label className="choice">
                <input type="radio" name="type" value="news" />
                <span>
                  <strong>{t('news')}</strong>
                  <span className="hint">{t('newsHint')}</span>
                </span>
              </label>
            </div>
          </fieldset>

          <section className="form-section">
            <h2>{t('people')}</h2>
            <PeoplePicker
              name="subjects"
              legend={t('whoIsItAbout')}
              hint={t('whoIsItAboutHint')}
              people={pickerPeople}
              defaultSelected={about ? [about.id] : []}
              required
            />
            <WhoseMemory people={pickerPeople} />
          </section>

          <section className="form-section">
            <h2>{t('theStory')}</h2>
            <label>
              <span>
                {t('title')} <span className="optional">{tc('optional')}</span>
              </span>
              <input name="title" maxLength={200} />
            </label>
            <label>
              {t('whatHappened')}
              <textarea name="body" rows={7} defaultValue={sharedText} />
            </label>
            <div className="field-grid">
              <label>
                <span>
                  {t('whenDidItHappen')} <span className="optional">{tc('optional')}</span>
                </span>
                <input name="occurredOn" placeholder={t('datePlaceholder')} />
              </label>
              <label className="inline" style={{ alignSelf: 'end', paddingBottom: 10 }}>
                <input type="checkbox" name="circa" /> {t('circa')}
              </label>
            </div>
          </section>

          <section className="form-section">
            <h2>{t('photosAndRecordings')}</h2>
            {shared.length > 0 && (
              <div>
                <p className="hint" style={{ margin: '0 0 8px' }}>
                  {t('sharedWithThisPost')}
                </p>
                <ul className="shared-files">
                  {shared.map((m) => (
                    <li key={m.id}>
                      <input type="hidden" name="sharedMedia" value={m.id} />
                      <Paperclip size={14} aria-hidden="true" />
                      {m.filename}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <MediaFiles
              label={shared.length ? t('addMoreFiles') : t('files')}
              hint={t('filesHint', { max: DIRECT_UPLOAD_MAX / 1024 ** 3 })}
              accept="image/*,audio/*,video/*,application/pdf,.opus"
            />
          </section>

          <PublishChoice canPublish={admin} cancelHref={about ? `/p/${about.slug}` : '/'} />
        </form>

        <aside className="form-aside" aria-label={tc('tips')}>
          <h2>{t('tipSomeoneElseTitle')}</h2>
          <p>{t('tipSomeoneElse')}</p>
          <h2>{t('tipDateTitle')}</h2>
          <p>{t('tipDate')}</p>
          <h2>{t('tipDocumentsTitle')}</h2>
          <p>{t('tipDocuments')}</p>
        </aside>
      </div>
    </Shell>
  )
}
