import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { kinship, type KinshipResult } from '@/lib/family/kinship'
import { loadPeopleIndex, type PersonSummary } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'

type Query = Record<string, string | string[] | undefined>

/** What every tab of a person's page needs: the viewer, the person and their graph. */
export async function loadPersonPage(slug: string, query: Query, subpath = '') {
  const path = `/p/${slug}${subpath}`
  const viewer = await requireViewer(
    currentPath(path, query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )
  const [index, graph] = await Promise.all([loadPeopleIndex(viewer.payload), viewerGraph(viewer)])
  const person = [...index.values()].find((p) => p.slug === slug)
  if (!person) notFound()

  const kinshipTo = (id: string): KinshipResult =>
    viewer.personId ? kinship(graph, viewer.personId, id, viewer.language, viewer.kinship) : { self: false, also: [] }
  const labels = shortLabels(viewer, graph, index.keys(), await getTranslations('lib'))

  const [talkCount] = await Promise.all([
    viewer.payload.count({ collection: 'discussion-messages', where: { person: { equals: person.id } } }),
  ])

  return {
    viewer,
    index,
    graph,
    person: person as PersonSummary,
    kinshipTo,
    labels,
    talkCount: talkCount.totalDocs,
    base: `/p/${slug}`,
    here: currentPath(path, query),
  }
}

export type PersonPageData = Awaited<ReturnType<typeof loadPersonPage>>
