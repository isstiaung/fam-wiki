import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { categoryTitle, inCategory } from '@/lib/categories'
import { loadPeopleIndex } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { PersonList } from '../../components'
import { Shell } from '../../shell/Shell'

type CategoryT = Awaited<ReturnType<typeof getTranslations<'browse.category'>>>

/** `place` is the native place as written, for "from-…" categories. */
function describe(t: CategoryT, slug: string, place: string) {
  if (slug === 'living') return t('living')
  if (slug === 'in-memory') return t('inMemory')
  // A string, so the year isn't formatted as a number ("1,950").
  if (slug.startsWith('born-')) return t('bornIn', { decade: slug.slice(5, -1) })
  return t('from', { place })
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
  const tLib = await getTranslations('lib')
  const title = first
    ? categoryTitle(slug, tLib, { nativePlace: nativePlace.get(first.id), birth: first.birth, isLiving: first.isLiving })
    : undefined
  if (!title || !members.length) notFound()

  const labels = shortLabels(viewer, graph, members.map((p) => p.id), tLib)
  const t = await getTranslations('browse.category')
  const place = nativePlace.get(first!.id)?.trim() ?? ''

  return (
    <Shell viewer={viewer} path={path}>
      <h1 className="page-title">{title}</h1>
      <p className="lede">
        {describe(t, slug, place)} {t('count', { count: members.length })}
      </p>
      <div className="columns">
        <PersonList people={members} labels={labels} />
      </div>
    </Shell>
  )
}
