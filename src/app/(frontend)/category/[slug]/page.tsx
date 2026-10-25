import { notFound } from 'next/navigation.js'
import React from 'react'

import { categoryTitle, inCategory } from '@/lib/categories'
import { loadPeopleIndex } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { PersonList } from '../../components'
import { Shell } from '../../shell/Shell'

function describe(slug: string, title: string) {
  if (slug === 'living') return 'Family members who are still with us.'
  if (slug === 'in-memory') return 'Family members who have passed away, remembered here.'
  if (slug.startsWith('born-')) return `Everyone born in the ${slug.slice(5, -1)}s, where we know the year.`
  return `Everyone whose native place is ${title.replace(/^People from /, '')}.`
}

/** People in an automatic category, listed like a wiki's category page. */
export default async function CategoryPage({ params, searchParams }: PageProps<'/category/[slug]'>) {
  const { slug: raw } = await params
  const slug = decodeURIComponent(raw)
  const query = await searchParams
  const path = currentPath(`/category/${raw}`, query)
  const viewer = await requireViewer(path, typeof query.lang === 'string' ? query.lang : undefined)

  // Native place isn't in the people index, so read it alongside.
  const [index, graph, places] = await Promise.all([
    loadPeopleIndex(viewer.payload),
    viewerGraph(viewer),
    viewer.payload.find({
      collection: 'people',
      where: { _status: { equals: 'published' } },
      pagination: false,
      depth: 0,
      select: { nativePlace: true },
    }),
  ])
  const nativePlace = new Map(places.docs.map((p) => [String(p.id), p.nativePlace]))

  const members = [...index.values()].filter((p) =>
    inCategory({ nativePlace: nativePlace.get(p.id), birth: p.birth, isLiving: p.isLiving }, slug),
  )
  const first = members[0]
  const title = first
    ? categoryTitle(slug, { nativePlace: nativePlace.get(first.id), birth: first.birth, isLiving: first.isLiving })
    : undefined
  if (!title || !members.length) notFound()

  const labels = shortLabels(viewer, graph, members.map((p) => p.id))

  return (
    <Shell viewer={viewer} path={path}>
      <h1 className="page-title">{title}</h1>
      <p className="lede">
        {describe(slug, title)} {members.length === 1 ? '1 person.' : `${members.length} people.`}
      </p>
      <div className="columns">
        <PersonList people={members} labels={labels} />
      </div>
    </Shell>
  )
}
