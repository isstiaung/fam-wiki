import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import React from 'react'

import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import { loadPersonContent } from '@/lib/content'
import { buildGraph, siblingsOf } from '@/lib/family/graph'
import { formatLifespan } from '@/lib/family/format'
import { kinship, type KinshipResult } from '@/lib/family/kinship'
import { loadFamily, loadPeopleIndex, type PersonSummary } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { currentPath, requireViewer } from '@/lib/viewer'
import { KinshipBadge, Notice, PersonList, TopBar } from '../../components'
import { ArticleSection, Discussion, EntryCard } from './sections'

const SUBMITTED: Record<string, string> = {
  entry: 'Thanks! Your post will appear for everyone once an admin approves it.',
  article: 'Thanks! Your edit will go live once an admin approves it.',
  details: 'Thanks! Your changes will go live once an admin approves them.',
  person: 'Thanks! The new relative will appear once an admin approves it.',
}

export default async function PersonPage({ params, searchParams }: PageProps<'/p/[slug]'>) {
  const { slug } = await params
  const query = await searchParams
  const path = `/p/${slug}`
  const viewer = await requireViewer(
    currentPath(path, query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )

  const [family, index] = await Promise.all([
    loadFamily(viewer.payload),
    loadPeopleIndex(viewer.payload),
  ])
  const person = [...index.values()].find((p) => p.slug === slug)
  if (!person) notFound()

  const [content, details] = await Promise.all([
    loadPersonContent(viewer, person.id),
    viewer.payload.findByID({ collection: 'people', id: person.id, depth: 0 }),
  ])
  const option = (options: { label: string; value: string }[], value?: string | null) =>
    options.find((o) => o.value === value)?.label
  const facts: [string, string | null | undefined][] = [
    ['Native place', details.nativePlace],
    ['Lives in', details.isLiving !== false ? details.currentLocation : undefined],
    ['Occupation', details.occupation],
    ['Education', details.education],
    ['Nakshatram', option(NAKSHATRA_OPTIONS, details.nakshatram)],
    ['Rasi', option(RASI_OPTIONS, details.rasi)],
    ['Phone', details.isLiving !== false ? details.phone : undefined],
    ['Email', details.isLiving !== false ? details.email : undefined],
  ]

  const graph = buildGraph(visibleFamily(family, viewer.role))
  const labelFor = (id: string): KinshipResult =>
    viewer.personId
      ? kinship(graph, viewer.personId, id, viewer.language, viewer.kinship)
      : { self: false, also: [] }

  const groups: [string, string[]][] = [
    ['Parents', graph.parents.get(person.id) ?? []],
    ['Partners', graph.partners.get(person.id) ?? []],
    ['Siblings', siblingsOf(graph, person.id)],
    ['Children', graph.children.get(person.id) ?? []],
  ]

  const lifespan = formatLifespan(person.birth, person.death, person.isLiving)
  const submitted = typeof query.submitted === 'string' ? SUBMITTED[query.submitted] : undefined

  return (
    <>
      <TopBar language={viewer.language} path={currentPath(path, query)} />
      <Notice message={submitted} error={query.error} />
      <h1>{person.displayName}</h1>
      <p className="muted">
        {[person.nicknames.length ? `Known as ${person.nicknames.join(', ')}` : '', lifespan]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <KinshipBadge result={labelFor(person.id)} showKey={viewer.role === 'admin'} />
      <p>
        <Link className="button" href={`/add?person=${person.id}`}>
          Add a memory or news
        </Link>{' '}
        <Link href={`/people/new?relative=${person.id}`}>Add a relative</Link> ·{' '}
        <Link href={`${path}/details`}>Edit details</Link> ·{' '}
        <Link href={`/tree?main=${person.id}`}>See in the tree</Link>
      </p>

      {facts.some(([, v]) => v) && (
        <dl className="facts">
          {facts
            .filter(([, v]) => v)
            .map(([label, value]) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </React.Fragment>
            ))}
        </dl>
      )}

      <ArticleSection article={content.article} editHref={`${path}/edit`} />

      {content.memories.length > 0 && (
        <section>
          <h2>Memories</h2>
          {content.memories.map((e) => (
            <EntryCard key={e.id} entry={e} back={path} />
          ))}
        </section>
      )}

      {content.news.length > 0 && (
        <section>
          <h2>News</h2>
          {content.news.map((e) => (
            <EntryCard key={e.id} entry={e} back={path} />
          ))}
        </section>
      )}

      {groups.map(([title, ids]) => {
        const people = ids
          .map((id) => index.get(id))
          .filter((p): p is PersonSummary => Boolean(p))
        if (!people.length) return null
        const labels = new Map(people.map((p) => [p.id, labelFor(p.id)]))
        return (
          <section key={title}>
            <h2>{title}</h2>
            <PersonList people={people} labels={labels} language={viewer.language} />
          </section>
        )
      })}

      <Discussion personId={person.id} messages={content.discussion} />
    </>
  )
}
