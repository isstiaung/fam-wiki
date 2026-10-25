import { PenLine, UserPlus } from 'lucide-react'
import Link from 'next/link'
import React from 'react'

import { formatLifespan } from '@/lib/family/format'
import { Avatar, KinshipBadge } from '../../components'
import type { PersonPageData } from './data'

export type PersonTab = 'article' | 'talk' | 'history'

/** Title, relationship to you, actions and tabs — shared by every tab of a person's page. */
export function PersonHeader({ data, tab }: { data: PersonPageData; tab: PersonTab }) {
  const { person, base, viewer, kinshipTo, talkCount } = data
  const lifespan = formatLifespan(person.birth, person.death, person.isLiving)
  const subtitle = [person.nicknames.length ? `Known as ${person.nicknames.join(', ')}` : '', lifespan]
    .filter(Boolean)
    .join('. ')

  return (
    <header>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/people">Everyone</Link> / {person.displayName}
      </nav>
      <div className="person-header">
        <Avatar name={person.displayName} photoUrl={person.photoUrl} />
        <div>
          <h1 className="page-title">{person.displayName}</h1>
          {subtitle && <p className="muted" style={{ margin: '2px 0 0' }}>{subtitle}</p>}
          <KinshipBadge result={kinshipTo(person.id)} showKey={viewer.role === 'admin'} />
        </div>
      </div>
      <div className="page-actions">
        <Link className="button" href={`/add?person=${person.id}`}>
          <PenLine aria-hidden="true" />
          Add a memory or news
        </Link>
        <Link className="button secondary" href={`/people/new?relative=${person.id}`}>
          <UserPlus aria-hidden="true" />
          Add a relative
        </Link>
      </div>
      <nav className="tabs" aria-label="Page">
        <Link href={base} aria-current={tab === 'article' ? 'page' : undefined}>
          Article
        </Link>
        <Link href={`${base}/talk`} aria-current={tab === 'talk' ? 'page' : undefined}>
          Talk {talkCount > 0 && <span className="count">{talkCount}</span>}
        </Link>
        <Link href={`${base}/history`} aria-current={tab === 'history' ? 'page' : undefined}>
          History
        </Link>
        <Link href={`${base}/edit`}>Edit article</Link>
        <Link href={`${base}/details`}>Edit details</Link>
        <Link href={`/tree?main=${person.id}`}>See in the tree</Link>
      </nav>
    </header>
  )
}
