import { notFound, redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { kinship, type KinshipResult } from '@/lib/family/kinship'
import { loadPeopleIndex, type PersonSummary } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { mergeLogs } from '@/lib/merge/apply'
import { visiblePhotos } from '@/lib/photos'
import { currentPath, requireViewer } from '@/lib/viewer'

type Query = Record<string, string | string[] | undefined>

const visiblePhotosOf = (viewer: Parameters<typeof visiblePhotos>[0], personId: string) => ({
  and: [visiblePhotos(viewer), { subjects: { in: [personId] } }],
})

/** What every tab of a person's page needs: the viewer, the person and their graph. */
export async function loadPersonPage(slug: string, query: Query, subpath = '') {
  const path = `/p/${slug}${subpath}`
  const viewer = await requireViewer(
    currentPath(path, query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )
  const [index, graph] = await Promise.all([loadPeopleIndex(viewer.payload), viewerGraph(viewer)])
  const person = [...index.values()].find((p) => p.slug === slug)
  if (!person) {
    // A page merged into someone else: links to it go to the person who
    // stayed (following later merges of that person too).
    const logs = (await mergeLogs(viewer.payload)).filter((log) => log.status === 'done')
    let merged = logs.find((log) => log.removed.slug === slug)
    for (let hops = 0; merged && !index.has(String(merged.kept.id)) && hops < 10; hops++) {
      const keptId = merged.kept.id
      merged = logs.find((log) => log.removed.id === keptId)
    }
    const kept = merged && index.get(String(merged.kept.id))
    if (kept) redirect(`/p/${kept.slug}${subpath}`)
    notFound()
  }

  const kinshipTo = (id: string): KinshipResult =>
    viewer.personId ? kinship(graph, viewer.personId, id, viewer.language, viewer.kinship) : { self: false, also: [] }
  const labels = shortLabels(viewer, graph, index.keys(), await getTranslations('lib'))

  const [talkCount, photoCount] = await Promise.all([
    viewer.payload.count({ collection: 'discussion-messages', where: { person: { equals: person.id } } }),
    viewer.payload.count({ collection: 'entries', where: visiblePhotosOf(viewer, person.id) }),
  ])

  return {
    viewer,
    index,
    graph,
    person: person as PersonSummary,
    kinshipTo,
    labels,
    talkCount: talkCount.totalDocs,
    photoCount: photoCount.totalDocs,
    base: `/p/${slug}`,
    here: currentPath(path, query),
  }
}

export type PersonPageData = Awaited<ReturnType<typeof loadPersonPage>>
