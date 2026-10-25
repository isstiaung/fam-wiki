import Link from 'next/link'
import React from 'react'

import { toChartData } from '@/lib/family/chart'
import { buildGraph } from '@/lib/family/graph'
import { loadFamily, loadPeopleIndex } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { shortLabels } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Shell } from '../shell/Shell'
import { FamilyTree } from './FamilyTree'

export const metadata = { title: 'Family tree' }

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

  const labels = shortLabels(viewer, graph, index.keys())
  const names = new Map([...index.values()].map((p) => [p.id, p.displayName]))

  return (
    <Shell viewer={viewer} path={currentPath('/tree', query)} active="tree">
      <h1 className="page-title">Family tree</h1>
      {main ? (
        <>
          <p className="lede tree-lede">
            Centred on <Link href={`/p/${main.slug}`}>{main.displayName}</Link>. Click anyone to centre on them.
            {viewer.personId && main.id !== viewer.personId && (
              <>
                {' '}
                <Link href={`/tree?main=${viewer.personId}&lang=${viewer.language}`}>Back to you</Link>.
              </>
            )}
          </p>
          <FamilyTree data={toChartData(visible, names, labels)} mainId={main.id} lang={viewer.language} />
          <p className="small muted tree-note">
            The same people can appear twice in the tree. The small toggle on a card
            shows or hides the repeated branch.
          </p>
        </>
      ) : (
        <p className="empty">Nobody is in the tree yet.</p>
      )}
    </Shell>
  )
}
