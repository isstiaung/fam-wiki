'use client'

import 'family-chart/styles/family-chart.css'

import { useRouter } from 'next/navigation.js'
import React, { useEffect, useRef } from 'react'

import type { ChartDatum } from '@/lib/family/chart'

/**
 * Interactive family tree (family-chart, D3). The family graph can contain
 * loops: a branch that appears twice is shown once with a toggle. Clicking a
 * card re-centres the tree on that person via the URL, so views can be shared.
 */
export function FamilyTree({ data, mainId, lang }: { data: ChartDatum[]; mainId: string; lang: string }) {
  const container = useRef<HTMLDivElement>(null)
  const router = useRouter()

  useEffect(() => {
    let cancelled = false
    // Loaded in the browser only: family-chart needs the DOM.
    import('family-chart').then((f3) => {
      const el = container.current
      if (cancelled || !el) return
      el.innerHTML = ''
      const chart = f3
        .createChart(el, data)
        .setAncestryDepth(3)
        .setProgenyDepth(2)
        .setShowSiblingsOfMain(true)
        .setDuplicateBranchToggle(true)
        .setTransitionTime(400)
      chart
        .setCardHtml()
        .setCardDisplay([['name'], ['label']])
        .setOnCardClick((_e: Event, d: { data: { id: string } }) => {
          router.push(`/tree?main=${d.data.id}&lang=${lang}`)
        })
      chart.updateMainId(mainId)
      chart.updateTree({ initial: true })
    })
    return () => {
      cancelled = true
    }
  }, [data, mainId, lang, router])

  return <div ref={container} className="f3 family-tree" data-testid="family-tree" />
}
