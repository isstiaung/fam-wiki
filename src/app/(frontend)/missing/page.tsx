import './missing.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { getFormatter, getTranslations } from 'next-intl/server'
import React from 'react'

import { formatFuzzyDate, formatLifespan } from '@/lib/family/format'
import {
  branchOf,
  closeFamilyOf,
  findGaps,
  generations,
  ISSUE_KINDS,
  MEMBER_KINDS,
  PAGE_KINDS,
  QUESTION_KINDS,
  WARNING_KINDS,
  type Issue,
  type IssueKind,
  type Summary,
} from '@/lib/family/gaps'
import { buildGraph } from '@/lib/family/graph'
import { LANGUAGES } from '@/lib/family/kinship/terms'
import { loadFamily, loadPeopleIndex, loadPersonFacts } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { shortLabels } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar } from '../components'
import { Shell } from '../shell/Shell'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('missing')
  return { title: t('title') }
}

/** Rows per kind on the overview, and when one kind is chosen. */
const PREVIEW = 8
const FULL = 200

const SECTIONS = [
  ['questions', QUESTION_KINDS],
  ['warnings', WARNING_KINDS],
  ['pages', PAGE_KINDS],
] as const

const STATS = ['birthYear', 'photo', 'article', 'memories', 'nativePlace'] as const satisfies (keyof Summary)[]

/**
 * What's missing: for admins, every gap and doubtful record in the family
 * (or one branch of it), to fill in before the family sees the wiki. Members
 * get a lighter "Help fill in" list about their own close family, without the
 * warnings, which are for admins to sort out.
 */
export default async function WhatsMissingPage({ searchParams }: PageProps<'/missing'>) {
  const query = await searchParams
  const path = currentPath('/missing', query)
  const viewer = await requireViewer(path, typeof query.lang === 'string' ? query.lang : undefined)
  const isAdmin = viewer.role === 'admin'
  const t = await getTranslations('missing')
  const tLib = await getTranslations('lib')
  const format = await getFormatter()

  const [index, family, facts] = await Promise.all([
    loadPeopleIndex(viewer.payload),
    loadFamily(viewer.payload),
    loadPersonFacts(viewer.payload),
  ])
  // Members see the neutral view, so a hidden relationship can't surface as a gap.
  const data = visibleFamily(family, viewer.role)
  const graph = buildGraph(data)

  const branch = isAdmin && typeof query.branch === 'string' && graph.people.has(query.branch) ? query.branch : undefined
  const kind = typeof query.kind === 'string' && (ISSUE_KINDS as string[]).includes(query.kind) ? (query.kind as IssueKind) : undefined
  const allowed = isAdmin ? ISSUE_KINDS : MEMBER_KINDS
  const scope = isAdmin
    ? branch
      ? branchOf(graph, branch)
      : undefined
    : viewer.personId && graph.people.has(viewer.personId)
      ? closeFamilyOf(graph, viewer.personId)
      : undefined

  const title = isAdmin ? t('title') : t('member.title')
  if (!isAdmin && !scope) {
    return (
      <Shell viewer={viewer} path={path} active="missing" narrow>
        <h1 className="page-title">{title}</h1>
        <p className="notice pending">{t.rich('member.notLinked', { link: (chunks) => <Link href="/me">{chunks}</Link> })}</p>
      </Shell>
    )
  }

  // Ask about the viewer's own language first, so examples read naturally.
  const languages = [viewer.language, ...LANGUAGES.filter((l) => l !== viewer.language)]
  const { summary, groups } = findGaps(data, facts, {
    scope,
    kinds: allowed,
    viewer: viewer.personId,
    languages,
    overrides: viewer.kinship.overrides,
  })

  const shown = new Map<IssueKind, Issue[]>()
  for (const k of allowed) {
    if (kind && k !== kind) continue
    if (groups[k].length) shown.set(k, groups[k].slice(0, kind ? FULL : PREVIEW))
  }
  const ids = new Set([...shown.values()].flat().flatMap((i) => [i.person, ...(i.other ? [i.other] : [])]))
  const labels = shortLabels(viewer, graph, ids, tLib)

  const href = (params: { branch?: string; kind?: IssueKind }) => {
    const qs = new URLSearchParams()
    if (params.branch) qs.set('branch', params.branch)
    if (params.kind) qs.set('kind', params.kind)
    const s = qs.toString()
    return s ? `/missing?${s}` : '/missing'
  }

  const personLink = (id: string | undefined) =>
    function PersonLink(chunks: React.ReactNode) {
      const p = id ? index.get(id) : undefined
      return p ? <Link href={`/p/${p.slug}`}>{chunks}</Link> : <>{chunks}</>
    }
  const name = (id?: string) => (id ? index.get(id)?.displayName ?? '' : '')

  const fixHref = (issue: Issue) => {
    const p = index.get(issue.person)!
    switch (issue.kind) {
      case 'parents':
        return `/people/new?relative=${p.id}&relation=parent`
      case 'photo':
        return `/p/${p.slug}/details#photo`
      case 'article':
        return `/p/${p.slug}/edit`
      case 'memories':
        return `/add?person=${p.id}`
      case 'duplicate':
        return `/people/merge?a=${p.id}&b=${issue.other}`
      case 'partnerLinkClash':
      case 'ownAncestor':
        return `/tree?main=${p.id}`
      default:
        return `/p/${p.slug}/details`
    }
  }

  const detail = (issue: Issue): React.ReactNode => {
    const p = index.get(issue.person)!
    const other = { other: personLink(issue.other), otherName: name(issue.other) }
    switch (issue.kind) {
      case 'ageOrder': {
        const ex = issue.example
        const term = ex ? (ex.latin ? `${ex.native} (${ex.latin})` : ex.native) : ''
        return (
          <>
            {ex &&
              (ex.viewer === viewer.personId
                ? t('item.settlesYou', { count: issue.settles!, target: name(ex.target), term })
                : t('item.settles', { count: issue.settles!, viewer: name(ex.viewer), target: name(ex.target), term }))}
            {issue.alsoThan?.length ? ` ${t('item.alsoThan', { names: issue.alsoThan.map(name).join(', ') })}` : ''}
          </>
        )
      }
      case 'birth':
        return issue.decadeOnly
          ? t('item.decadeOnly', { date: formatFuzzyDate(p.birth, tLib) ?? '' })
          : formatLifespan(p.birth, p.death, p.isLiving, tLib)
      case 'duplicate':
        return t.rich('item.duplicate', other)
      case 'childBeforeParent':
        return t.rich('item.childBeforeParent', other)
      case 'youngParent':
        return t.rich('item.youngParent', other)
      case 'partnerLinkClash':
        return t.rich('item.partnerLinkClash', other)
      case 'veryOld':
        return t('item.veryOld', { years: issue.years! })
      default:
        return formatLifespan(p.birth, p.death, p.isLiving, tLib)
    }
  }

  const row = (issue: Issue) => {
    const p = index.get(issue.person)
    if (!p) return null
    const label = labels.get(p.id)
    return (
      <li key={`${issue.kind}-${issue.person}-${issue.other ?? ''}`}>
        <Avatar name={p.displayName} photoUrl={p.photoUrl} size="tiny" />
        <div className="gap-text">
          <div className="gap-title">
            {issue.kind === 'ageOrder' ? (
              t.rich('item.ageQuestion', {
                person: personLink(issue.person),
                than: personLink(issue.other),
                name: p.displayName,
                thanName: name(issue.other),
              })
            ) : (
              <Link href={`/p/${p.slug}`}>{p.displayName}</Link>
            )}
            {label && issue.kind !== 'ageOrder' && <span className="gap-label">{label}</span>}
          </div>
          <div className="gap-detail">{detail(issue)}</div>
        </div>
        <Link className="button secondary gap-fix" href={fixHref(issue)}>
          {t(`fix.${issue.kind}`)}
        </Link>
      </li>
    )
  }

  // Branches to filter by: anyone with children, oldest generations first.
  const { generation } = generations(graph)
  const branches = isAdmin
    ? [...index.values()]
        .filter((p) => graph.children.has(p.id))
        .sort((a, b) => (generation.get(a.id) ?? 0) - (generation.get(b.id) ?? 0) || a.displayName.localeCompare(b.displayName))
    : []

  const percent = (n: number) => Math.round((n / summary.people) * 100)
  const total = (k: IssueKind) => groups[k].length

  return (
    <Shell viewer={viewer} path={path} active="missing">
      <h1 className="page-title">{title}</h1>
      <p className="lede">{isAdmin ? t('lede') : t('member.lede')}</p>

      {isAdmin && summary.people > 0 && (
        <section className="completeness" aria-label={t('summaryLabel')}>
          <p className="completeness-people">
            {branch ? t('branchOption', { name: name(branch) }) + ' · ' : ''}
            {t('summaryPeople', { count: summary.people })}
          </p>
          <ul>
            {STATS.map((stat) => (
              <li key={stat}>
                <span className="completeness-bar" aria-hidden="true">
                  <span style={{ width: `${percent(summary[stat])}%` }} />
                </span>
                {t('summaryStat', { percent: percent(summary[stat]), what: t(`stats.${stat}`) })}
              </li>
            ))}
          </ul>
        </section>
      )}

      {isAdmin && (
        <form className="gap-filters" method="get" action="/missing" aria-label={t('filters')}>
          <label>
            <span>{t('branch')}</span>
            <select name="branch" defaultValue={branch ?? ''}>
              <option value="">{t('wholeFamily')}</option>
              {branches.map((p) => (
                <option key={p.id} value={p.id}>
                  {t('branchOption', { name: p.displayName })}
                </option>
              ))}
            </select>
          </label>
          {kind && <input type="hidden" name="kind" value={kind} />}
          <button type="submit" className="button secondary">
            {t('apply')}
          </button>
          <span className="hint small muted">{t('branchHint')}</span>
        </form>
      )}

      <nav className="gap-kinds" aria-label={t('kindsLabel')}>
        <Link href={href({ branch })} aria-current={!kind ? 'page' : undefined}>
          {t('allKinds')}
        </Link>
        {allowed
          .filter((k) => total(k) > 0 || k === kind)
          .map((k) => (
            <Link key={k} href={href({ branch, kind: k })} aria-current={k === kind ? 'page' : undefined}>
              {t(`kinds.${k}`)} <span className="count">{format.number(total(k))}</span>
            </Link>
          ))}
      </nav>

      {shown.size === 0 && (
        <p className="empty">
          {index.size === 0 ? t('emptyTree') : kind ? t('nothingOfKind') : isAdmin ? t('nothing') : t('member.nothing')}
        </p>
      )}

      {SECTIONS.map(([section, kinds]) => {
        const present = (kinds as readonly IssueKind[]).filter((k) => shown.has(k))
        if (!present.length) return null
        return (
          <section key={section} className={`gap-section gap-${section}`}>
            <h2 className="section-title">{t(`sections.${section}`)}</h2>
            {present.map((k) => (
              <section key={k} id={k} className="gap-group">
                <h3>
                  {t(`kinds.${k}`)} <span className="count">{format.number(total(k))}</span>
                </h3>
                <p className="muted small">{t(`why.${k}`)}</p>
                <ul className="gaps">{shown.get(k)!.map(row)}</ul>
                {!kind && total(k) > PREVIEW && (
                  <p className="small">
                    <Link href={href({ branch, kind: k })}>{t('showAll', { count: total(k) })}</Link>
                  </p>
                )}
                {kind && total(k) > FULL && <p className="small muted">{t('showingFirst', { shown: FULL, count: total(k) })}</p>}
              </section>
            ))}
          </section>
        )
      })}
    </Shell>
  )
}
