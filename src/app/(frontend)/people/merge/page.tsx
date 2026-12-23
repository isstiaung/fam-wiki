import '../../forms.css'
import './merge.css'

import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatDateTime } from '@/lib/dates'
import { formatLifespan } from '@/lib/family/format'
import { loadPeopleIndex, type PersonSummary } from '@/lib/family/load'
import { loadMerge, mergeLogs, mergeStamp } from '@/lib/merge/apply'
import {
  ARTICLE_CHOICES,
  planMerge,
  unionNicknames,
  type ArticleChoice,
  type FieldRow,
  type MergePerson,
  type Side,
} from '@/lib/merge/plan'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar, Notice } from '../../components'
import { PeoplePicker } from '../../PeoplePicker'
import { Shell } from '../../shell/Shell'
import { SubmitButton } from '../../tell/SubmitButton'
import { mergePeople } from './actions'
import { FieldValue } from './values'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('merge')
  return { title: t('metaTitle') }
}

const SIDES: Side[] = ['kept', 'removed']
const ARTICLE_LABELS = {
  append: 'moves.articleAppend',
  kept: 'moves.articleKept',
  removed: 'moves.articleRemoved',
} as const satisfies Record<ArticleChoice, string>

const idParam =(v: string | string[] | undefined) => (typeof v === 'string' && /^\d+$/.test(v) ? v : undefined)

/**
 * Merge two people (admins): pick them, compare their details side by side,
 * choose what to keep, see what moves and anything that stops the merge.
 */
export default async function MergePage({ searchParams }: PageProps<'/people/merge'>) {
  const query = await searchParams
  const path = currentPath('/people/merge', query)
  const viewer = await requireViewer(path)
  if (viewer.role !== 'admin') notFound()
  const t = await getTranslations('merge')
  const tLib = await getTranslations('lib')
  const tc = await getTranslations('common')
  const index = await loadPeopleIndex(viewer.payload)

  const [a, b] = [idParam(query.a), idParam(query.b)]
  const chosen = a && b && a !== b && index.has(a) && index.has(b)
  const breadcrumb = (
    <nav className="breadcrumbs" aria-label={tc('breadcrumb')}>
      <Link href="/people">{tc('everyone')}</Link> / {t('breadcrumb')}
    </nav>
  )

  if (!chosen) {
    const people = [...index.values()].map((p) => ({
      id: p.id,
      name: p.displayName,
      nicknames: p.nicknames,
      label: formatLifespan(p.birth, p.death, p.isLiving, tLib),
    }))
    const logs = (await mergeLogs(viewer.payload)).slice(0, 10)
    return (
      <Shell viewer={viewer} path={path}>
        {breadcrumb}
        <h1 className="page-title">{t('heading')}</h1>
        <p className="lede form-intro">{t('intro')}</p>
        <Notice error={query.error} />
        {a && b && <p className="notice pending">{t('pick.notFound')}</p>}
        <form method="get" action="/people/merge" className="form merge-pick">
          <div className="merge-pickers">
            <PeoplePicker name="a" people={people} legend={t('pick.first')} hint={t('pick.firstHint')} multiple={false} required defaultSelected={a && index.has(a) ? [a] : []} />
            <PeoplePicker name="b" people={people} legend={t('pick.second')} hint={t('pick.secondHint')} multiple={false} required defaultSelected={b && index.has(b) ? [b] : []} />
          </div>
          <input type="hidden" name="keep" value="first" />
          <div className="form-actions">
            <button type="submit" className="button">
              {t('pick.compare')}
            </button>
          </div>
        </form>

        {logs.length > 0 && (
          <section>
            <h2 className="section-title">{t('recent')}</h2>
            <ul className="merge-logs">
              {logs.map((log) => (
                <li key={log.id}>
                  <Link href={`/people/merge/${log.id}`}>{t('recentItem', { removed: log.removed.name, kept: log.kept.name })}</Link>
                  <span className="muted small">{t('recentMeta', { at: formatDateTime(log.at), by: log.by.name })}</span>
                  {log.status === 'undone' && <span className="merge-badge">{t('undoneBadge')}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </Shell>
    )
  }

  // Who stays: the first picked when coming from the picker, else whoever was added first.
  const keep = query.keep === b ? b : query.keep === a || query.keep === 'first' ? a : String(Math.min(Number(a), Number(b)))
  const gone = keep === a ? b : a
  const loaded = await loadMerge(viewer.payload, Number(keep), Number(gone))
  if (!loaded) notFound()
  const plan = planMerge(loaded.ctx, {}, tLib)
  const { kept, removed } = loaded.ctx
  const [keptSummary, removedSummary] = [index.get(keep)!, index.get(gone)!]
  const [keptName, removedName] = [keptSummary.displayName, removedSummary.displayName]

  // Photo thumbnails for the comparison.
  const photoIds = plan.fields.filter((f) => f.field === 'photo').flatMap((f) => [f.kept, f.removed]).filter((v): v is number => typeof v === 'number')
  const photos = new Map<number, string>()
  if (photoIds.length) {
    const media = await viewer.payload.find({ collection: 'media', where: { id: { in: photoIds } }, depth: 0, pagination: false, overrideAccess: true })
    for (const m of media.docs) photos.set(m.id, m.sizes?.thumbnail?.url || m.url || '')
  }

  const shown = plan.fields.filter((f) => f.kept != null || f.removed != null)
  const nicknames = unionNicknames(kept, removed)
  const places = [...new Set([...(kept.placesLived ?? []), ...(removed.placesLived ?? [])].map((p) => p.place))]
  const pendingError = loaded.ctx.pending.length > 0
  const swapHref = `/people/merge?a=${a}&b=${b}&keep=${gone}`

  const personCard = (p: PersonSummary, doc: MergePerson, stays: boolean) => (
    <div className={`merge-person ${stays ? 'stays' : 'goes'}`}>
      <Avatar name={p.displayName} photoUrl={p.photoUrl} size="small" />
      <div>
        <span className="merge-role">{stays ? t('stays') : t('goes')}</span>
        <Link href={`/p/${p.slug}`} className="merge-name">
          {p.displayName}
        </Link>
        <span className="muted small">
          {[formatLifespan(p.birth, p.death, p.isLiving, tLib), `#${doc.id}`].filter(Boolean).join(' · ')}
        </span>
        {stays ? <span className="hint">{t('staysHint')}</span> : <Link href={swapHref} className="small">{t('swap', { name: p.displayName })}</Link>}
      </div>
    </div>
  )

  const option = (row: FieldRow, side: Side) => {
    const value = side === 'kept' ? row.kept : row.removed
    return (
      <label key={side} className={`merge-option${row.suggested === side ? ' suggested' : ''}`}>
        <input type="radio" name={`field.${row.field}`} value={side} defaultChecked={row.pick === side} />
        <span className="merge-value">
          {/* Shown on phones, where there's no column heading to say whose value this is. */}
          <span className="merge-side">{side === 'kept' ? keptName : removedName}</span>
          <FieldValue field={row.field} value={value} photos={photos} name={side === 'kept' ? keptName : removedName} />
          {row.suggested === side && <span className="merge-badge ok">{t('suggested')}</span>}
        </span>
      </label>
    )
  }

  return (
    <Shell viewer={viewer} path={path}>
      {breadcrumb}
      <h1 className="page-title">{t('heading')}</h1>
      <Notice error={query.error} />

      <div className="merge-people">
        {personCard(keptSummary, kept, true)}
        {personCard(removedSummary, removed, false)}
      </div>

      {plan.errors.length > 0 && (
        <div className="notice error merge-problems" role="alert">
          <strong>{t('problems')}</strong>
          <ul>
            {plan.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
          {pendingError && <Link href="/admin/review">{t('reviewQueue')}</Link>}
        </div>
      )}
      {plan.warnings.length > 0 && (
        <div className="notice pending">
          <strong>{t('warnings')}</strong>
          <ul>
            {plan.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <form action={mergePeople} className="form merge-form">
        <input type="hidden" name="kept" value={keep} />
        <input type="hidden" name="removed" value={gone} />
        <input type="hidden" name="seen" value={mergeStamp(loaded)} />

        <section className="form-section" aria-labelledby="merge-details">
          <h2 id="merge-details">{t('details')}</h2>
          <p className="hint">{t('detailsHint')}</p>
          <div className="merge-table">
            <div className="merge-row merge-head" aria-hidden="true">
              <span>{t('field')}</span>
              <span className="merge-head-names">
                <span>{keptName}</span>
                <span>{removedName}</span>
              </span>
            </div>
            {shown.map((row) => (
              <div key={row.field} className={`merge-row${row.conflict ? ' conflict' : row.differs ? ' differs' : ''}`}>
                <span className="merge-label" aria-hidden={row.differs}>
                  {t(`fields.${row.field}`)}
                  {row.conflict && <span className="merge-badge danger">{t('conflict')}</span>}
                </span>
                {row.differs ? (
                  <fieldset className="merge-options">
                    <legend className="visually-hidden">
                      {t(`fields.${row.field}`)}
                      {row.conflict && ` (${t('conflict')})`}
                    </legend>
                    {SIDES.map((side) => option(row, side))}
                  </fieldset>
                ) : (
                  <span className="merge-same">
                    <FieldValue field={row.field} value={row.kept} photos={photos} name={keptName} />
                    <span className="muted small">{t('same')}</span>
                  </span>
                )}
              </div>
            ))}
            {nicknames.length > 0 && (
              <div className="merge-row">
                <span className="merge-label">{t('fields.nicknames')}</span>
                <span className="merge-same">
                  {nicknames.join(', ')} <span className="muted small">{t('combined')}</span>
                </span>
              </div>
            )}
            {places.length > 0 && (
              <div className="merge-row">
                <span className="merge-label">{t('fields.placesLived')}</span>
                <span className="merge-same">
                  {places.join(', ')} <span className="muted small">{t('combined')}</span>
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="form-section" aria-labelledby="merge-moves">
          <h2 id="merge-moves">{t('moves.heading')}</h2>
          <ul className="merge-moves">
            {plan.links.length > 0 && <li>{t('moves.parentLinks', { count: plan.links.length, name: keptName })}</li>}
            {plan.dropLinks.length > 0 && <li>{t('moves.droppedLinks', { count: plan.dropLinks.length, name: keptName })}</li>}
            {plan.partnerships.length > 0 && <li>{t('moves.partnerships', { count: plan.partnerships.length })}</li>}
            {plan.dropPartnerships.length > 0 && <li>{t('moves.droppedPartnerships', { count: plan.dropPartnerships.length, name: keptName })}</li>}
            {plan.entries.length > 0 && <li>{t('moves.entries', { count: plan.entries.length })}</li>}
            {plan.article.kind === 'move' && <li>{t('moves.articleMoves', { name: keptName })}</li>}
            {plan.messages.length > 0 && <li>{t('moves.messages', { count: plan.messages.length })}</li>}
            {plan.accounts.length > 0 && (
              <li>
                {t('moves.accounts', {
                  removed: removedName,
                  kept: keptName,
                  emails: loaded.ctx.accounts.filter((x) => plan.accounts.some((p) => p.id === x.id)).map((x) => x.email).join(', '),
                })}
              </li>
            )}
            {plan.submissions.length > 0 && <li>{t('moves.submissions', { count: plan.submissions.length, name: keptName })}</li>}
            {plan.writes <= 2 && plan.article.kind === 'none' && <li>{t('moves.nothing', { name: removedName })}</li>}
          </ul>
          {plan.article.kind === 'both' && (
            <fieldset className="merge-article">
              <legend>{t('moves.articleBoth')}</legend>
              <div className="choices">
                {ARTICLE_CHOICES.map((choice) => (
                  <label key={choice} className="choice">
                    <input type="radio" name="article" value={choice} defaultChecked={choice === 'append'} />
                    {t(ARTICLE_LABELS[choice], { kept: keptName, removed: removedName })}
                  </label>
                ))}
              </div>
              <span className="hint">{t('moves.articleHint')}</span>
            </fieldset>
          )}
          <p className="hint">{t('moves.writes', { count: plan.writes })}</p>
        </section>

        <div className="form-actions">
          <SubmitButton label={t('submit', { removed: removedName, kept: keptName })} pendingLabel={t('merging')} disabled={plan.errors.length > 0} />
        </div>
      </form>
    </Shell>
  )
}
