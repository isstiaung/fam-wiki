import { PenLine, UserPlus } from 'lucide-react'
import Link from 'next/link'
import React from 'react'

import { formatLifespan } from '@/lib/family/format'
import { Avatar, KinshipBadge } from '../../components'
import type { PersonPageData } from './data'

export type PersonTab = 'article' | 'talk' | 'history'

/** Title, relationship to you, actions and tabs — shared by every tab of a person's page. */
export function PersonHeader({ data, tab }: { data: PersonPageData; tab: PersonTab }) {
  const { person, base, viewer, kinshipTo, talkCount, index } = data
  const relation = kinshipTo(person.id)
  const ageUnknown = relation.primary?.ageUnknown
  const unsure = ageUnknown && index.get(ageUnknown.person)
  const than = ageUnknown && (ageUnknown.than === viewer.personId ? 'you' : index.get(ageUnknown.than)?.displayName)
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
          <KinshipBadge result={relation} showKey={viewer.role === 'admin'} />
          {unsure && than && (
            // The word depends on who is older, e.g. periyappa or chithappa.
            <p className="kinship-hint">
              Older or younger than {than}?{' '}
              <Link href={`/p/${unsure.slug}/details`}>Add {unsure.displayName}’s birth year</Link> to show the right
              word.
            </p>
          )}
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
