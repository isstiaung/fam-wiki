import React from 'react'

import { buildGraph } from '@/lib/family/graph'
import { kinship, type KinshipResult } from '@/lib/family/kinship'
import { loadFamily, loadPeopleIndex } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { currentPath, requireViewer } from '@/lib/viewer'
import { PersonList, TopBar } from './components'

export default async function HomePage({ searchParams }: PageProps<'/'>) {
  const query = await searchParams
  const viewer = await requireViewer(
    currentPath('/', query),
    typeof query.lang === 'string' ? query.lang : undefined,
  )

  const [family, index] = await Promise.all([
    loadFamily(viewer.payload),
    loadPeopleIndex(viewer.payload),
  ])
  const graph = buildGraph(visibleFamily(family, viewer.role))

  const labels = new Map<string, KinshipResult>()
  if (viewer.personId) {
    for (const id of index.keys()) {
      labels.set(id, kinship(graph, viewer.personId, id, viewer.language, { ...viewer.kinship, maxAlternatives: 0 }))
    }
  }

  const me = viewer.personId ? index.get(viewer.personId) : undefined

  return (
    <>
      <TopBar language={viewer.language} path={currentPath('/', query)} />
      <h1>{me ? `Hello, ${me.displayName}` : 'Your family'}</h1>
      {!me && (
        <p className="notice">
          Your account isn’t linked to anyone in the tree yet, so we can’t show how people are
          related to you. <a href="/me">Find yourself in the tree</a>.
        </p>
      )}
      <h2>Everyone ({index.size})</h2>
      <PersonList people={[...index.values()]} labels={labels} language={viewer.language} />
    </>
  )
}
