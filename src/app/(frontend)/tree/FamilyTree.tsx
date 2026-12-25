'use client'

import 'family-chart/styles/family-chart.css'
import './tree.css'

import { useRouter } from 'next/navigation.js'
import React, { useEffect, useRef, useState } from 'react'

import type { ChartDatum } from '@/lib/family/chart'
import { initials } from '@/lib/text'

// family-chart writes cards with innerHTML, so names must be escaped here.
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** The parts of family-chart's tree node a card uses. */
interface CardDatum {
  data: { id: string; data: Record<string, unknown> }
  duplicate?: number
}

/**
 * A card in the same style as the rest of the wiki: initials, name, and how
 * they're related to you. Long names take two lines, and the card's title
 * holds the whole name and relationship when even that isn't enough. The viewer's own card is marked by id, not by the
 * text of its label, which depends on the interface language.
 */
const cardHtml = (selfId: string | undefined) => (d: CardDatum) => {
  const name = String(d.data.data.name ?? '')
  const label = String(d.data.data.label ?? '')
  const isYou = selfId !== undefined && d.data.id === selfId
  return `
    <div class="card-inner tree-card" title="${escapeHtml(label ? `${name} · ${label}` : name)}">
      <span class="tree-avatar" aria-hidden="true">${escapeHtml(initials(name))}</span>
      <span class="tree-text">
        <span class="tree-name">${escapeHtml(name)}</span>
        ${label ? `<span class="tree-label${isYou ? ' is-you' : ''}">${escapeHtml(label)}</span>` : ''}
      </span>
      ${d.duplicate ? `<div class="f3-card-duplicate-tag">×${d.duplicate}</div>` : ''}
    </div>`
}

/**
 * Interactive family tree (family-chart, D3). The family graph can contain
 * loops: a branch that appears twice is shown once with a toggle. Clicking a
 * card re-centres the tree on that person via the URL, so views can be shared.
 * `repeatedNote` explains the toggle, and shows only when the tree has one. It
 * comes after `children` so that nothing moves when it appears.
 */
export function FamilyTree({
  data,
  mainId,
  selfId,
  lang,
  repeatedNote,
  children,
}: {
  data: ChartDatum[]
  mainId: string
  selfId?: string
  lang: string
  repeatedNote: string
  children?: React.ReactNode
}) {
  const container = useRef<HTMLDivElement>(null)
  const router = useRouter()
  const [repeated, setRepeated] = useState(false)

  useEffect(() => {
    let cancelled = false
    // Loaded in the browser only: family-chart needs the DOM.
    import('family-chart').then((f3) => {
      const el = container.current
      if (cancelled || !el) return
      el.innerHTML = ''
      // d3 moves the cards, so the stylesheet's reduced-motion rule can't reach it.
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const chart = f3
        .createChart(el, data)
        .setAncestryDepth(3)
        .setProgenyDepth(2)
        .setShowSiblingsOfMain(true)
        .setDuplicateBranchToggle(true)
        // Opening and closing a repeated branch: quick, and none for reduced motion.
        .setTransitionTime(still ? 0 : 250)
        .setCardXSpacing(230)
        .setCardYSpacing(130)
      chart
        .setCardHtml()
        .setCardInnerHtmlCreator(cardHtml(selfId))
        .setOnCardClick((_e: Event, d: { data: { id: string } }) => {
          router.push(`/tree?main=${d.data.id}&lang=${lang}`)
        })
      chart.updateMainId(mainId)
      // Fitting the whole tree on a phone makes every name unreadable; start
      // at full size on the main person and let them pan instead.
      // (`initial` always fits, so it's off for phones.) No entrance either
      // way: the chart is built afresh on every click, and its generation-by-
      // generation fan-out took a second and a half each time.
      chart.updateTree(
        el.clientWidth < 700
          ? { initial: false, tree_position: 'main_to_middle', transition_time: 0 }
          : { initial: true, transition_time: 0 },
      )
      setRepeated(el.querySelector('.f3-toggle-div') !== null)
    })
    return () => {
      cancelled = true
    }
  }, [data, mainId, selfId, lang, router])

  return (
    <>
      <div ref={container} className="f3 family-tree" data-testid="family-tree" />
      {children}
      {repeated && (
        <p className="small muted tree-note" data-testid="tree-repeated-note">
          {repeatedNote}
        </p>
      )}
    </>
  )
}
