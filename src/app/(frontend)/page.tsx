import Link from 'next/link'
import { getFormatter, getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDay } from '@/lib/dates'
import { formatFuzzyDate } from '@/lib/family/format'
import { loadPeopleIndex } from '@/lib/family/load'
import { featuredPerson, fromTheArchives, onThisDay, recentChanges } from '@/lib/mainPage'
import { shorten } from '@/lib/text'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar } from './components'
import { HomeSearch } from './HomeSearch'
import { Shell } from './shell/Shell'

export default async function MainPage({ searchParams }: PageProps<'/'>) {
  const query = await searchParams
  const viewer = await requireViewer(
    currentPath('/', query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )

  const index = await loadPeopleIndex(viewer.payload)
  const tLib = await getTranslations('lib')
  const [occasions, featured, archive, changes] = await Promise.all([
    onThisDay(viewer.payload, index),
    featuredPerson(viewer.payload, index),
    fromTheArchives(viewer.payload),
    recentChanges(viewer.payload, tLib, 8),
  ])
  const me = viewer.personId ? index.get(viewer.personId) : undefined

  const t = await getTranslations('home')
  const tMissing = await getTranslations('missing')
  const format = await getFormatter()
  const monthName = (month: number) =>
    format.dateTime(new Date(Date.UTC(2000, month - 1, 15)), { month: 'short', timeZone: 'UTC' })
  const archiveWhen = archive?.when ? formatFuzzyDate(archive.when, tLib) : undefined
  // For the <link>…</link> tags in rich messages.
  const linkTo = (href: string) =>
    function LinkChunks(chunks: React.ReactNode) {
      return <Link href={href}>{chunks}</Link>
    }
  const personLink = (slug: string) => linkTo(`/p/${slug}`)
  const occasionText = (o: (typeof occasions)[number]) => {
    const [first, second] = o.people
    switch (o.kind) {
      case 'birthday':
        return t.rich('occasion.birthday', {
          name: first.name,
          years: o.years,
          inDays: o.inDays,
          person: personLink(first.slug),
        })
      case 'remembrance':
        return t.rich('occasion.remembrance', {
          name: first.name,
          years: o.years,
          inDays: o.inDays,
          person: personLink(first.slug),
        })
      case 'anniversary':
        return t.rich('occasion.anniversary', {
          firstName: first.name,
          secondName: second.name,
          years: o.years,
          inDays: o.inDays,
          first: personLink(first.slug),
          second: personLink(second.slug),
        })
    }
  }

  return (
    <Shell viewer={viewer} path={currentPath('/', query)} active="home">
      <section className="home-hero">
        <h1 className="page-title">{me ? t('hello', { name: me.displayName }) : t('yourFamily')}</h1>
        <p className="lede">{t('lede', { count: index.size })}</p>
        {!me && (
          <p className="notice pending">
            {t.rich('notLinked', { link: linkTo('/me') })}
          </p>
        )}
        <HomeSearch />
        {viewer.role === 'admin' && (
          <p className="small muted home-admin-link">{tMissing.rich('homeLink', { link: linkTo('/missing') })}</p>
        )}
      </section>

      <div className="home-grid">
        <div>
          <h2 className="section-title">{t('onThisDay')}</h2>
          {occasions.length === 0 ? (
            <p className="empty">{t('nothingThisWeek')}</p>
          ) : (
            <ul className="days">
              {occasions.map((o, i) => (
                <li key={i}>
                  <span className={o.inDays === 0 ? 'day-badge today' : 'day-badge'}>
                    <b>{o.day}</b>
                    <span>{monthName(o.month)}</span>
                  </span>
                  <span>{occasionText(o)}</span>
                </li>
              ))}
            </ul>
          )}

          <h2 className="section-title">{t('fromTheArchives')}</h2>
          {archive ? (
            <figure className="archive" style={{ margin: 0 }}>
              {archive.photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
                <img
                  className="archive-photo"
                  src={archive.photoUrl}
                  alt=""
                  width={archive.photoSize?.width}
                  height={archive.photoSize?.height}
                />
              )}
              <blockquote>
                {archive.entry.title && <strong>{archive.entry.title}. </strong>}
                {archive.entry.body && shorten(archive.entry.body, 280)}
              </blockquote>
              {archive.person && (
                <figcaption className="muted small">
                  {archiveWhen
                    ? t.rich('memoryOfWhen', {
                        name: archive.person.name,
                        when: archiveWhen,
                        link: linkTo(`/p/${archive.person.slug}#entry-${archive.entry.id}`),
                      })
                    : t.rich('memoryOf', {
                        name: archive.person.name,
                        link: linkTo(`/p/${archive.person.slug}#entry-${archive.entry.id}`),
                      })}
                </figcaption>
              )}
            </figure>
          ) : (
            <p className="empty">
              {t.rich('noMemories', { link: linkTo('/add') })}
            </p>
          )}
        </div>

        <div>
          {featured && <h2 className="section-title">{t('featured')}</h2>}
          {featured && (
            <div className="featured">
              <Avatar name={featured.person.displayName} photoUrl={featured.person.photoUrl} />
              <div>
                <h3>
                  <Link href={`/p/${featured.person.slug}`}>{featured.person.displayName}</Link>
                </h3>
                <p className="muted small">
                  {featured.excerpt ?? t('featuredNoExcerpt')}
                </p>
                <Link href={`/p/${featured.person.slug}`}>{t('readAbout', { name: featured.person.displayName })}</Link>
              </div>
            </div>
          )}

          <h2 className="section-title">{t('recentChanges')}</h2>
          {changes.length === 0 ? (
            <p className="empty">{t('nothingYet')}</p>
          ) : (
            <ul className="changes">
              {changes.map((c) => (
                <li key={c.id}>
                  <Avatar name={c.by} size="tiny" />
                  <div>
                    <Link href={c.href}>{c.what}</Link>
                    {c.detail && <span className="change-detail">{c.detail}</span>}
                    <time dateTime={c.at}>{t('changeByline', { by: c.by, when: formatDay(c.at) })}</time>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="small" style={{ marginTop: 10 }}>
            <Link href="/recent">{t('allRecentChanges')}</Link>
          </p>
        </div>
      </div>
    </Shell>
  )
}
