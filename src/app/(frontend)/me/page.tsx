import '../forms.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDay } from '@/lib/dates'
import { loadPeopleIndex, refId } from '@/lib/family/load'
import { LANGUAGE_NAMES, LANGUAGES } from '@/lib/family/kinship/terms'
import { changeTitle, collectionLabel, pendingChanges } from '@/lib/moderation'
import { currentPath, requireViewer } from '@/lib/viewer'
import { setKinshipLanguage } from '../actions'
import { Avatar, Notice } from '../components'
import { Shell } from '../shell/Shell'
import { claimPerson } from '../treeActions'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('account.me')
  return { title: t('metaTitle') }
}

export default async function MePage({ searchParams }: PageProps<'/me'>) {
  const query = await searchParams
  const t = await getTranslations('account.me')
  const tLib = await getTranslations('lib')
  const viewer = await requireViewer(currentPath('/me', query))
  const [pending, index] = await Promise.all([
    pendingChanges(viewer.payload, { submittedBy: viewer.user.id }),
    loadPeopleIndex(viewer.payload),
  ])
  const me = viewer.personId ? index.get(viewer.personId) : undefined
  const requested = index.get(refId(viewer.user.requestedPerson) ?? '')
  const name = viewer.user.name || me?.displayName || t('yourAccount')

  return (
    <Shell viewer={viewer} path={currentPath('/me', query)} active="me" narrow>
      <div className="person-header">
        <Avatar name={name} photoUrl={me?.photoUrl} />
        <div>
          <h1 className="page-title">{name}</h1>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            {viewer.role === 'admin' ? t('familyAdmin') : t('familyMember')}
          </p>
        </div>
      </div>
      <Notice
        error={query.error}
        message={
          query.saved === '1' ? t('saved') : query.claimed === '1' ? t('claimed') : undefined
        }
      />

      <section className="form-section" style={{ marginTop: 28 }}>
        <h2>{t('inTheTree')}</h2>
        {me ? (
          <p style={{ margin: 0 }}>
            {t.rich('youAre', {
              name: me.displayName,
              link: (chunks) => <Link href={`/p/${me.slug}`}>{chunks}</Link>,
            })}
          </p>
        ) : index.size === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {t('emptyTree')}
          </p>
        ) : requested ? (
          <p className="notice pending" style={{ margin: 0 }}>
            {t('waitingForConfirmation', { name: requested.displayName })}
          </p>
        ) : (
          <form action={claimPerson} className="stack">
            <label>
              {t('findYourself')}
              <span className="hint">{t('findYourselfHint')}</span>
              <select name="person" required defaultValue="">
                <option value="" disabled>
                  {t('chooseWhoYouAre')}
                </option>
                {[...index.values()].map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-actions">
              <button type="submit" className="button">
                {t('thisIsMe')}
              </button>
              <span className="muted small">
                {t.rich('notInTree', { link: (chunks) => <Link href="/people/new">{chunks}</Link> })}
              </span>
            </div>
          </form>
        )}
      </section>

      <section className="form-section" style={{ marginTop: 36 }}>
        <h2>{t('waitingForReview')}</h2>
        {pending.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {t('nothingWaiting')}
          </p>
        ) : (
          <>
            <p className="hint">{t('pendingCount', { count: pending.length })}</p>
            <ul className="history">
              {pending.map((c) => (
                <li key={`${c.collection}-${c.id}`}>
                  <span className="status">{c.isNew ? t('statusNew') : t('statusEdit')}</span>
                  <strong>{changeTitle(c, tLib)}</strong>
                  <span className="muted">{collectionLabel(c.collection, tLib)}</span>
                  <time className="muted small" dateTime={c.updatedAt} style={{ marginLeft: 'auto' }}>
                    {formatDay(c.updatedAt)}
                  </time>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="form-section" style={{ marginTop: 36 }}>
        <h2>{t('relationshipNames')}</h2>
        <form action={setKinshipLanguage} className="stack">
          <label>
            {t('showRelationshipsIn')}
            <select name="language" defaultValue={viewer.user.kinshipLanguage ?? 'en'}>
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {/* English names alongside the native ones, so everyone can find their language. */}
                  {lang === 'en'
                    ? LANGUAGE_NAMES[lang]
                    : t('languageOption', { native: LANGUAGE_NAMES[lang], english: t(`inEnglish.${lang}`) })}
                </option>
              ))}
            </select>
          </label>
          <div>
            <button type="submit" className="button">
              {t('save')}
            </button>
          </div>
        </form>
      </section>
    </Shell>
  )
}
