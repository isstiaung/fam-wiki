import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { toChartData } from '@/lib/family/chart'
import { buildGraph } from '@/lib/family/graph'
import { loadFamily, loadPeopleIndex } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { shortLabels } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Shell } from '../shell/Shell'
import { FamilyTree } from './FamilyTree'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('tree')
  return { title: t('title') }
}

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

  const labels = shortLabels(viewer, graph, index.keys(), await getTranslations('lib'))
  const names = new Map([...index.values()].map((p) => [p.id, p.displayName]))
  const t = await getTranslations('tree')

  return (
    <Shell viewer={viewer} path={currentPath('/tree', query)} active="tree">
      <h1 className="page-title">{t('title')}</h1>
      {main ? (
        <>
          <p className="lede tree-lede">
            {t.rich('centredOn', {
              name: main.displayName,
              link: (chunks) => <Link href={`/p/${main.slug}`}>{chunks}</Link>,
            })}
            {viewer.personId && main.id !== viewer.personId && (
              <>
                {' '}
                {t.rich('backToYou', {
                  link: (chunks) => <Link href={`/tree?main=${viewer.personId}&lang=${viewer.language}`}>{chunks}</Link>,
                })}
              </>
            )}
          </p>
          <FamilyTree
            data={toChartData(visible, names, labels)}
            mainId={main.id}
            selfId={viewer.personId}
            lang={viewer.language}
            repeatedNote={t('repeatedBranchNote')}
          >
            <p className="small muted tree-note">
              {t.rich('downloadGedcom', {
                link: (chunks) => (
                  <a href="/export/gedcom" download>
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </FamilyTree>
        </>
      ) : (
        <p className="empty">{t('empty')}</p>
      )}
    </Shell>
  )
}
