import { Eye, Merge, PenLine, UserPlus } from 'lucide-react'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import React from 'react'

import { formatLifespan } from '@/lib/family/format'
import { Avatar, KinshipBadge } from '../../components'
import { startViewingAs } from '../../viewAsActions'
import type { PersonPageData } from './data'

export type PersonTab = 'article' | 'photos' | 'talk' | 'history'

const ageLink = (slug: string) =>
  function AgeLink(chunks: React.ReactNode) {
    return <Link href={`/p/${slug}/details`}>{chunks}</Link>
  }

/** A tab's name, as wide as its bold self, so the tabs stay put as the current one turns bold. */
function TabLabel({ text }: { text: string }) {
  return (
    <span className="tab-label" data-text={text}>
      {text}
    </span>
  )
}

/** Title, relationship to you, actions and tabs — shared by every tab of a person's page. */
export function PersonHeader({ data, tab }: { data: PersonPageData; tab: PersonTab }) {
  const t = useTranslations('person.header')
  const tLib = useTranslations('lib')
  const tMerge = useTranslations('merge')
  const format = useFormatter()
  const { person, base, viewer, kinshipTo, talkCount, photoCount, index } = data
  const relation = kinshipTo(person.id)
  const ageUnknown = relation.primary?.ageUnknown
  const unsure = ageUnknown && index.get(ageUnknown.person)
  const thanYou = !!ageUnknown && ageUnknown.than === viewer.personId
  const than = ageUnknown && !thanYou ? index.get(ageUnknown.than)?.displayName : undefined
  const lifespan = formatLifespan(person.birth, person.death, person.isLiving, tLib)
  const subtitle = [person.nicknames.length ? t('knownAs', { names: person.nicknames.join(', ') }) : '', lifespan]
    .filter(Boolean)
    .join('. ')

  return (
    <header>
      <nav className="breadcrumbs" aria-label={t('breadcrumb')}>
        <Link href="/people">{t('everyone')}</Link> / {person.displayName}
      </nav>
      <div className="person-header">
        <Avatar name={person.displayName} photoUrl={person.photoUrl} />
        <div>
          <h1 className="page-title">{person.displayName}</h1>
          {subtitle && <p className="muted" style={{ margin: '2px 0 0' }}>{subtitle}</p>}
          <KinshipBadge result={relation} showKey={viewer.role === 'admin'} />
          {unsure && (thanYou || than) && (
            // The word depends on who is older, e.g. periyappa or chithappa.
            <p className="kinship-hint">
              {than
                ? t.rich('ageHintOther', { than, name: unsure.displayName, link: ageLink(unsure.slug) })
                : t.rich('ageHintYou', { name: unsure.displayName, link: ageLink(unsure.slug) })}
            </p>
          )}
        </div>
      </div>
      <div className="page-actions">
        <Link className="button" href={`/add?person=${person.id}`}>
          <PenLine aria-hidden="true" />
          {t('addMemoryOrNews')}
        </Link>
        <Link className="button secondary" href={`/people/new?relative=${person.id}`}>
          <UserPlus aria-hidden="true" />
          {t('addRelative')}
        </Link>
        {/* Admins check what this relative will see before inviting them. */}
        {viewer.role === 'admin' && person.isLiving && (
          <form action={startViewingAs}>
            <input type="hidden" name="person" value={person.id} />
            <input type="hidden" name="back" value={data.here} />
            <button type="submit" className="button secondary">
              <Eye aria-hidden="true" />
              {t('viewAs', { name: person.displayName })}
            </button>
          </form>
        )}
        {viewer.role === 'admin' && (
          <Link className="button secondary" href={`/people/merge?a=${person.id}&keep=first`}>
            <Merge aria-hidden="true" />
            {tMerge('personAction')}
          </Link>
        )}
      </div>
      <nav className="tabs" aria-label={t('tabsLabel')}>
        <Link href={base} aria-current={tab === 'article' ? 'page' : undefined}>
          <TabLabel text={t('tabs.article')} />
        </Link>
        <Link href={`${base}/photos`} aria-current={tab === 'photos' ? 'page' : undefined}>
          <TabLabel text={t('tabs.photos')} />{' '}
          {photoCount > 0 && <span className="count">{format.number(photoCount)}</span>}
        </Link>
        <Link href={`${base}/talk`} aria-current={tab === 'talk' ? 'page' : undefined}>
          <TabLabel text={t('tabs.talk')} /> {talkCount > 0 && <span className="count">{format.number(talkCount)}</span>}
        </Link>
        <Link href={`${base}/history`} aria-current={tab === 'history' ? 'page' : undefined}>
          <TabLabel text={t('tabs.history')} />
        </Link>
        <Link href={`${base}/edit`}>{t('tabs.editArticle')}</Link>
        <Link href={`${base}/details`}>{t('tabs.editDetails')}</Link>
        <Link href={`/tree?main=${person.id}`}>{t('tabs.seeInTree')}</Link>
      </nav>
    </header>
  )
}
