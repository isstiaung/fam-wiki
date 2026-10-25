import Link from 'next/link'
import React from 'react'

import { formatDay } from '@/lib/dates'
import { formatFuzzyDate } from '@/lib/family/format'
import { loadPeopleIndex } from '@/lib/family/load'
import { featuredPerson, fromTheArchives, onThisDay, recentChanges, type Occasion } from '@/lib/mainPage'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar } from './components'
import { HomeSearch } from './HomeSearch'
import { Shell } from './shell/Shell'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function occasionText(o: Occasion) {
  const names = (
    <>
      {o.people.map((p, i) => (
        <React.Fragment key={p.slug}>
          {i > 0 && ' and '}
          <Link href={`/p/${p.slug}`}>{p.name}</Link>
        </React.Fragment>
      ))}
    </>
  )
  const when = o.inDays === 0 ? 'today' : o.inDays === 1 ? 'tomorrow' : `in ${o.inDays} days`
  switch (o.kind) {
    case 'birthday':
      return <>{names} turns {o.years} {when}</>
    case 'remembrance':
      return <>Remembering {names}: {o.years} years {when}</>
    case 'anniversary':
      return <>{names}: {o.years} years married {when}</>
  }
}

export default async function MainPage({ searchParams }: PageProps<'/'>) {
  const query = await searchParams
  const viewer = await requireViewer(
    currentPath('/', query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )

  const index = await loadPeopleIndex(viewer.payload)
  const [occasions, featured, archive, changes] = await Promise.all([
    onThisDay(viewer.payload, index),
    featuredPerson(viewer.payload, index),
    fromTheArchives(viewer.payload),
    recentChanges(viewer.payload, 8),
  ])
  const me = viewer.personId ? index.get(viewer.personId) : undefined

  return (
    <Shell viewer={viewer} path={currentPath('/', query)} active="home">
      <section className="home-hero">
        <h1 className="page-title">{me ? `Hello, ${me.displayName}` : 'Your family'}</h1>
        <p className="lede">
          {index.size} people, their stories and how they’re related, kept together by the family.
        </p>
        {!me && (
          <p className="notice pending">
            Your account isn’t linked to anyone in the tree yet, so relationship names can’t be shown.{' '}
            <Link href="/me">Find yourself in the tree</Link>.
          </p>
        )}
        <HomeSearch />
      </section>

      <div className="home-grid">
        <div>
          <h2 className="section-title">On this day</h2>
          {occasions.length === 0 ? (
            <p className="empty">
              Nothing this week. Birthdays and anniversaries appear here once people’s exact dates are
              in their details.
            </p>
          ) : (
            <ul className="days">
              {occasions.map((o, i) => (
                <li key={i}>
                  <span className={o.inDays === 0 ? 'day-badge today' : 'day-badge'}>
                    <b>{o.day}</b>
                    <span>{MONTHS[o.month - 1]}</span>
                  </span>
                  <span>{occasionText(o)}</span>
                </li>
              ))}
            </ul>
          )}

          <h2 className="section-title">From the archives</h2>
          {archive ? (
            <figure className="archive" style={{ margin: 0 }}>
              {archive.photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
                <img className="archive-photo" src={archive.photoUrl} alt="" />
              )}
              <blockquote>
                {archive.entry.title && <strong>{archive.entry.title}. </strong>}
                {archive.entry.body && archive.entry.body.length > 280
                  ? `${archive.entry.body.slice(0, 277)}…`
                  : archive.entry.body}
              </blockquote>
              {archive.person && (
                <figcaption className="muted small">
                  A memory of{' '}
                  <Link href={`/p/${archive.person.slug}#entry-${archive.entry.id}`}>{archive.person.name}</Link>
                  {archive.when ? `, ${formatFuzzyDate(archive.when)}` : ''}
                </figcaption>
              )}
            </figure>
          ) : (
            <p className="empty">
              No memories yet. <Link href="/add">Share the first one</Link>: a story, a photo or a voice
              note from Paati.
            </p>
          )}
        </div>

        <div>
          <h2 className="section-title">Featured</h2>
          {featured && (
            <div className="featured">
              <Avatar name={featured.person.displayName} photoUrl={featured.person.photoUrl} />
              <div>
                <h3>
                  <Link href={`/p/${featured.person.slug}`}>{featured.person.displayName}</Link>
                </h3>
                <p className="muted small">
                  {featured.excerpt ?? 'Nobody has written about them yet. Know their story?'}
                </p>
                <Link href={`/p/${featured.person.slug}`}>Read about {featured.person.displayName}</Link>
              </div>
            </div>
          )}

          <h2 className="section-title">Recent changes</h2>
          {changes.length === 0 ? (
            <p className="empty">Nothing yet.</p>
          ) : (
            <ul className="changes">
              {changes.map((c) => (
                <li key={c.id}>
                  <Avatar name={c.by} size="tiny" />
                  <div>
                    <Link href={c.href}>{c.what}</Link>
                    {c.detail && <span className="change-detail">{c.detail}</span>}
                    <time dateTime={c.at}>
                      {c.by}, {formatDay(c.at)}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="small" style={{ marginTop: 10 }}>
            <Link href="/recent">All recent changes</Link>
          </p>
        </div>
      </div>
    </Shell>
  )
}
