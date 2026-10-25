import Link from 'next/link'
import React from 'react'

import { formatDay } from '@/lib/dates'
import { recentChanges, type Change } from '@/lib/mainPage'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar } from '../components'
import { Shell } from '../shell/Shell'

export const metadata = { title: 'Recent changes' }

const timeZone = () => process.env.DISPLAY_TIMEZONE || 'Asia/Kolkata'
const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: timeZone() })

/** Everything published lately, newest first, grouped by day. */
export default async function RecentChangesPage({ searchParams }: PageProps<'/recent'>) {
  const query = await searchParams
  const path = currentPath('/recent', query)
  const viewer = await requireViewer(path, typeof query.lang === 'string' ? query.lang : undefined)
  const changes = await recentChanges(viewer.payload, 60)

  const days = new Map<string, Change[]>()
  for (const change of changes) {
    const day = formatDay(change.at)
    days.set(day, [...(days.get(day) ?? []), change])
  }

  return (
    <Shell viewer={viewer} path={path} active="recent" narrow>
      <h1 className="page-title">Recent changes</h1>
      <p className="lede">New people, articles, memories and news, as they’re published.</p>

      {changes.length === 0 ? (
        <p className="empty">
          Nothing has been published yet. <Link href="/add">Share a memory</Link> to get things started.
        </p>
      ) : (
        [...days].map(([day, list]) => (
          <section key={day}>
            <h2 className="section-title">{day}</h2>
            <ul className="changes">
              {list.map((c) => (
                <li key={c.id}>
                  <Avatar name={c.by} size="tiny" />
                  <div>
                    <Link href={c.href}>{c.what}</Link>
                    {c.detail && <span className="change-detail">{c.detail}</span>}
                    <time dateTime={c.at}>
                      {c.by}, {formatTime(c.at)}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </Shell>
  )
}
