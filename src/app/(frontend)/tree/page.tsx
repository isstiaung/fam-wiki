import Link from 'next/link'
import React from 'react'

import { toChartData } from '@/lib/family/chart'
import { buildGraph } from '@/lib/family/graph'
import { kinship } from '@/lib/family/kinship'
import { loadFamily, loadPeopleIndex } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { currentPath, requireViewer } from '@/lib/viewer'
import { TopBar } from '../components'
import { FamilyTree } from './FamilyTree'

export default async function TreePage({ searchParams }: PageProps<'/tree'>) {
  const query = await searchParams
  const viewer = await requireViewer(
    currentPath('/tree', query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )
  const [family, index] = await Promise.all([
    loadFamily(viewer.payload),
    loadPeopleIndex(viewer.payload),
  ])
  const visible = visibleFamily(family, viewer.role)
  const graph = buildGraph(visible)

  const requested = typeof query.main === 'string' ? query.main : undefined
  const mainId =
    (requested && index.has(requested) && requested) ||
    (viewer.personId && index.has(viewer.personId) && viewer.personId) ||
    index.keys().next().value
  const main = mainId ? index.get(mainId) : undefined

  const labels = new Map<string, string>()
  if (viewer.personId) {
    for (const id of index.keys()) {
      const result = kinship(graph, viewer.personId, id, viewer.language, { ...viewer.kinship, maxAlternatives: 0 })
      labels.set(id, result.self ? 'you' : (result.primary?.native ?? ''))
    }
  }
  const names = new Map([...index.values()].map((p) => [p.id, p.displayName]))

  return (
    <>
      <TopBar language={viewer.language} path={currentPath('/tree', query)} />
      <h1>Family tree</h1>
      {main ? (
        <>
          <p className="muted">
            Centred on <Link href={`/p/${main.slug}`}>{main.displayName}</Link>. Click anyone to
            centre on them; a toggle marks a branch that appears twice because of a marriage within
            the family.
          </p>
          <FamilyTree data={toChartData(visible, names, labels)} mainId={main.id} lang={viewer.language} />
        </>
      ) : (
        <p className="notice">Nobody is in the tree yet.</p>
      )}
    </>
  )
}
