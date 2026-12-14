import '../../forms.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { nameKey } from '@/lib/family/gaps'
import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice } from '../../components'
import { PersonFields } from '../../PersonFields'
import { PublishChoice } from '../../PublishChoice'
import { Shell } from '../../shell/Shell'
import { proposeRelative } from '../../treeActions'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('forms.newPerson')
  return { title: t('metaTitle') }
}

const RELATIONS = ['child', 'parent', 'sibling', 'partner'] as const
const KINDS = ['biological', 'adoptive', 'step', 'guardian'] as const

/** Add a relative of someone already in the tree. */
export default async function NewPersonPage({ searchParams }: PageProps<'/people/new'>) {
  const query = await searchParams
  const t = await getTranslations('forms.newPerson')
  const tc = await getTranslations('common')
  const viewer = await requireViewer(currentPath('/people/new', query))
  const index = await loadPeopleIndex(viewer.payload)
  const people = [...index.values()]
  const relative = typeof query.relative === 'string' ? query.relative : ''
  const relation = typeof query.relation === 'string' ? query.relation : 'child'
  // A red [[link]] to someone not in the tree yet brings their name along.
  const name = typeof query.name === 'string' ? query.name : ''
  const back = currentPath('/people/new', { relative, relation, name: name || undefined })
  const of = index.get(relative)
  // Following a red link: say if someone with that name is already here.
  const wanted = name ? nameKey(name) : ''
  const lookalikes = wanted
    ? people
        .filter((p) => [p.displayName, p.displayName.split(/\s+/)[0], ...p.nicknames].some((n) => nameKey(n) === wanted))
        .slice(0, 5)
    : []

  return (
    <Shell viewer={viewer} path={currentPath('/people/new', query)} active="new-person">
      {of && (
        <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
          <Link href="/people">{tc('everyone')}</Link> / <Link href={`/p/${of.slug}`}>{of.displayName}</Link> /{' '}
          {t('breadcrumb')}
        </nav>
      )}
      <h1 className="page-title">{name ? t('headingNamed', { name }) : t('heading')}</h1>
      <p className="lede form-intro">{viewer.role === 'admin' ? t('introAdmin') : t('intro')}</p>
      <Notice error={query.error} />
      {lookalikes.length > 0 && (
        <div className="notice pending lookalikes">
          {t('lookalikes', { count: lookalikes.length, name })}{' '}
          {lookalikes.map((p, i) => (
            <React.Fragment key={p.id}>
              {i > 0 && ', '}
              <Link href={`/p/${p.slug}`}>{p.displayName}</Link>
            </React.Fragment>
          ))}
        </div>
      )}

      {people.length === 0 ? (
        // Everyone joins through a relative, so the first people come from an import.
        <p className="empty">
          {viewer.role === 'admin'
            ? t.rich('emptyTreeAdmin', { link: (chunks) => <Link href="/admin/import">{chunks}</Link> })
            : t('emptyTree')}
        </p>
      ) : (
        <div className="form-layout">
          <form action={proposeRelative} className="form">
            <input type="hidden" name="back" value={back} />

            <section className="form-section">
              <h2>{t('howRelated')}</h2>
              <div className="field-grid">
                <label>
                  {t('relatedTo')}
                  <select name="relative" required defaultValue={relative}>
                    <option value="" disabled>
                      {t('chooseSomeone')}
                    </option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('theyAre')}
                  <select name="relation" defaultValue={relation}>
                    {RELATIONS.map((value) => (
                      <option key={value} value={value}>
                        {t(`relations.${value}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>
                    {t('parentLink')} <span className="optional">{t('parentLinkNote')}</span>
                  </span>
                  <select name="kind" defaultValue="biological">
                    {KINDS.map((value) => (
                      <option key={value} value={value}>
                        {t(`kinds.${value}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>
                    {t('otherParent')} <span className="optional">{t('otherParentNote')}</span>
                  </span>
                  <select name="otherParent" defaultValue="">
                    <option value="">{t('nobodyElse')}</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </section>

            <section className="form-section">
              <h2>{t('whoAreThey')}</h2>
              <label>
                {t('existing')}
                <span className="hint">{t('existingHint')}</span>
                <select name="existing" defaultValue="">
                  <option value="">{t('someoneNew')}</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <PersonFields person={name ? { givenName: name } : undefined} />

            <PublishChoice canPublish={viewer.role === 'admin'} cancelHref={of ? `/p/${of.slug}` : '/people'} />
          </form>

          <aside className="form-aside" aria-label={tc('tips')}>
            <h2>{t('tipPartTitle')}</h2>
            <p>{t('tipPart')}</p>
            <h2>{t('tipNameTitle')}</h2>
            <p>{t('tipName')}</p>
            <h2>{t('tipLinkTitle')}</h2>
            <p>{t('tipLink')}</p>
          </aside>
        </div>
      )}
    </Shell>
  )
}
