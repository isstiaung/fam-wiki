'use client'

import { useTranslations } from 'next-intl'
import React, { useActionState, useMemo, useState } from 'react'

import { END_REASONS, fuzzyText, GENDERS, PARENT_KINDS, type Proposal } from '@/lib/tell/schema'
import { factStatus, planTelling, type Decisions, type FamilySnapshot } from '@/lib/tell/review'
import { applyReview, type ApplyState } from './actions'

const initialState: ApplyState = { errors: [], warnings: [] }

function Quote({ text, label }: { text: string; label: string }) {
  if (!text) return null
  return (
    <blockquote className="tell-quote" aria-label={label}>
      {text}
    </blockquote>
  )
}

/**
 * Every proposed item as a row to tick and edit: who each person is (someone
 * in the tree or someone new), facts with their source quote and any clash
 * with the tree, relationships and stories. The same checks the server runs
 * on apply run here as you edit, so problems show before you click.
 */
export function TellReview({
  id,
  proposal,
  family,
  initial,
  hasSource,
  stamp,
}: {
  id: number
  /** The proposal's fingerprint (proposalStamp), sent back so the apply uses the proposal shown here. */
  stamp: string
  proposal: Proposal
  family: FamilySnapshot
  initial: Decisions
  hasSource: boolean
}) {
  const t = useTranslations('tell.review')
  const tLib = useTranslations('lib')
  const [d, setD] = useState(initial)
  const [state, action, pending] = useActionState(applyReview, initialState)

  const known = useMemo(() => new Map(family.people.map((p) => [p.id, p])), [family])
  const refIndex = useMemo(() => new Map(proposal.people.map((p, i) => [p.ref, i])), [proposal])
  const personOf = (ref: string) => {
    const i = refIndex.get(ref)
    return i === undefined ? undefined : d.people[i]
  }
  const existingOf = (ref: string) => {
    const id = personOf(ref)?.existingId
    return id == null ? undefined : known.get(id)
  }
  const nameOf = (ref: string) => {
    const p = personOf(ref)
    if (!p) return ref
    if (p.existingId != null) return known.get(p.existingId)?.displayName ?? ref
    return [p.givenName, p.familyName].filter(Boolean).join(' ') || ref
  }
  const ticked = (...refs: string[]) => refs.every((ref) => personOf(ref)?.include)
  const missing = (...refs: string[]) => refs.find((ref) => !personOf(ref)?.include)

  const live = useMemo(() => planTelling(proposal, d, family, tLib), [proposal, d, family, tLib])

  function update<K extends Exclude<keyof Decisions, 'attachSource'>>(key: K, i: number, patch: Partial<Decisions[K][number]>) {
    setD((prev) => ({ ...prev, [key]: prev[key].map((item, j) => (j === i ? { ...item, ...patch } : item)) }))
  }

  const empty =
    !proposal.people.length && !proposal.facts.length && !proposal.parentLinks.length && !proposal.partnerships.length && !proposal.stories.length
  const relationships = proposal.parentLinks.length + proposal.partnerships.length

  const Needs = ({ refs }: { refs: string[] }) => {
    const ref = missing(...refs)
    return ref ? <p className="hint">{t('needsPerson', { name: nameOf(ref) })}</p> : null
  }

  return (
    <div className="tell-review">
      <section className="tell-summary">
        <h2>{t('summary')}</h2>
        <p>{proposal.summary}</p>
      </section>
      {empty && <p className="empty">{t('nothingProposed')}</p>}

      {proposal.people.length > 0 && (
        <section>
          <h2 className="section-title">{t('people')}</h2>
          <p className="hint">{t('peopleHint')}</p>
          <ul className="tell-items">
            {proposal.people.map((p, i) => {
              const decision = d.people[i]
              const existing = decision.existingId == null ? undefined : known.get(decision.existingId)
              return (
                <li key={p.ref} className={decision.include ? 'tell-item' : 'tell-item off'}>
                  <div className="tell-head">
                    <label className="tell-check">
                      <input
                        type="checkbox"
                        checked={decision.include}
                        onChange={(e) => update('people', i, { include: e.target.checked })}
                        aria-label={t('includeItem', { item: nameOf(p.ref) })}
                      />
                      <strong>{nameOf(p.ref)}</strong>
                    </label>
                    <span className={`tell-badge ${existing ? 'same' : 'new'}`}>{existing ? t('inTree') : t('new')}</span>
                    {existing && p.existingId === decision.existingId && p.matchConfidence && (
                      <span className={`tell-badge ${p.matchConfidence === 'low' ? 'conflict' : 'fill'}`}>
                        {t(`confidence.${p.matchConfidence}`)}
                      </span>
                    )}
                  </div>
                  <Quote text={p.quote} label={t('quote')} />
                  {p.matchReason && <p className="small muted">{p.matchReason}</p>}
                  {p.uncertain && <p className="tell-flag">{t('uncertain', { note: p.uncertain })}</p>}

                  <div className="tell-match" role="radiogroup">
                    <label className="tell-radio">
                      <input
                        type="radio"
                        name={`match-${p.ref}`}
                        checked={decision.existingId != null}
                        onChange={() => update('people', i, { existingId: p.existingId ?? family.people[0]?.id ?? null })}
                        disabled={!family.people.length}
                      />
                      {t('sameAs')}
                    </label>
                    <select
                      aria-label={t('sameAs')}
                      value={decision.existingId ?? ''}
                      onChange={(e) => update('people', i, { existingId: e.target.value ? Number(e.target.value) : null })}
                    >
                      <option value="">{t('pickPerson')}</option>
                      {family.people.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.birth
                            ? `${person.displayName} (${t('born', { date: fuzzyText(person.birth) })})`
                            : person.displayName}
                        </option>
                      ))}
                    </select>
                    <label className="tell-radio">
                      <input
                        type="radio"
                        name={`match-${p.ref}`}
                        checked={decision.existingId == null}
                        onChange={() => update('people', i, { existingId: null })}
                      />
                      {t('someoneNew')}
                    </label>
                  </div>
                  {decision.existingId == null && (
                    <div className="tell-fields-row">
                      <label>
                        {t('givenName')}
                        <input value={decision.givenName} onChange={(e) => update('people', i, { givenName: e.target.value })} />
                      </label>
                      <label>
                        {t('familyName')}
                        <input value={decision.familyName} onChange={(e) => update('people', i, { familyName: e.target.value })} />
                      </label>
                      <label>
                        {t('gender')}
                        <select
                          value={decision.gender}
                          onChange={(e) => update('people', i, { gender: e.target.value as (typeof GENDERS)[number] })}
                        >
                          {GENDERS.map((g) => (
                            <option key={g} value={g}>
                              {t(`genders.${g}`)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {proposal.facts.length > 0 && (
        <section>
          <h2 className="section-title">{t('facts')}</h2>
          <ul className="tell-items">
            {proposal.facts.map((f, i) => {
              const decision = d.facts[i]
              const field = tLib(`tell.field.${f.field}`)
              const { status, current } = factStatus(f.field, decision.value, existingOf(f.person))
              const usable = ticked(f.person)
              return (
                <li key={i} className={decision.include && usable ? 'tell-item' : 'tell-item off'}>
                  <div className="tell-head">
                    <label className="tell-check">
                      <input
                        type="checkbox"
                        checked={decision.include && usable}
                        disabled={!usable}
                        onChange={(e) => update('facts', i, { include: e.target.checked })}
                        aria-label={t('includeItem', { item: `${nameOf(f.person)}: ${field}` })}
                      />
                      <strong>{nameOf(f.person)}</strong>
                      <span className="muted">{field}</span>
                    </label>
                    <span className={`tell-badge ${status}`}>{t(`status.${status}`, { current, field })}</span>
                  </div>
                  <input
                    className="tell-value"
                    aria-label={`${nameOf(f.person)}: ${field}`}
                    value={decision.value}
                    onChange={(e) => update('facts', i, { value: e.target.value })}
                  />
                  <Quote text={f.quote} label={t('quote')} />
                  {f.uncertain && <p className="tell-flag">{t('uncertain', { note: f.uncertain })}</p>}
                  <Needs refs={[f.person]} />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {relationships > 0 && (
        <section>
          <h2 className="section-title">{t('relationships')}</h2>
          <ul className="tell-items">
            {proposal.parentLinks.map((l, i) => {
              const decision = d.parentLinks[i]
              const usable = ticked(l.parent, l.child)
              const title = t('parentOf', { parent: nameOf(l.parent), child: nameOf(l.child) })
              return (
                <li key={`link-${i}`} className={decision.include && usable ? 'tell-item' : 'tell-item off'}>
                  <div className="tell-head">
                    <label className="tell-check">
                      <input
                        type="checkbox"
                        checked={decision.include && usable}
                        disabled={!usable}
                        onChange={(e) => update('parentLinks', i, { include: e.target.checked })}
                        aria-label={t('includeItem', { item: title })}
                      />
                      <strong>{title}</strong>
                    </label>
                    <label className="tell-inline">
                      {t('kind')}
                      <select
                        value={decision.kind}
                        onChange={(e) => update('parentLinks', i, { kind: e.target.value as (typeof PARENT_KINDS)[number] })}
                      >
                        {PARENT_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {t(`kinds.${k}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <Quote text={l.quote} label={t('quote')} />
                  {l.uncertain && <p className="tell-flag">{t('uncertain', { note: l.uncertain })}</p>}
                  <Needs refs={[l.parent, l.child]} />
                </li>
              )
            })}
            {proposal.partnerships.map((m, i) => {
              const decision = d.partnerships[i]
              const usable = ticked(m.a, m.b)
              const title = t('partners', { a: nameOf(m.a), b: nameOf(m.b) })
              return (
                <li key={`partners-${i}`} className={decision.include && usable ? 'tell-item' : 'tell-item off'}>
                  <div className="tell-head">
                    <label className="tell-check">
                      <input
                        type="checkbox"
                        checked={decision.include && usable}
                        disabled={!usable}
                        onChange={(e) => update('partnerships', i, { include: e.target.checked })}
                        aria-label={t('includeItem', { item: title })}
                      />
                      <strong>{title}</strong>
                    </label>
                  </div>
                  <div className="tell-fields-row">
                    <label>
                      {t('order')}
                      <input
                        type="number"
                        min={1}
                        value={decision.order ?? ''}
                        onChange={(e) => update('partnerships', i, { order: e.target.value ? Number(e.target.value) : null })}
                      />
                    </label>
                    <label>
                      {t('married')}
                      <input value={decision.start} onChange={(e) => update('partnerships', i, { start: e.target.value })} />
                    </label>
                    <label>
                      {t('ended')}
                      <input value={decision.end} onChange={(e) => update('partnerships', i, { end: e.target.value })} />
                    </label>
                    <label>
                      {t('endReason')}
                      <select
                        value={decision.endReason ?? ''}
                        onChange={(e) =>
                          update('partnerships', i, {
                            endReason: (e.target.value || null) as (typeof END_REASONS)[number] | null,
                          })
                        }
                      >
                        <option value="">{t('endReasons.none')}</option>
                        {END_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {t(`endReasons.${r}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <Quote text={m.quote} label={t('quote')} />
                  {m.uncertain && <p className="tell-flag">{t('uncertain', { note: m.uncertain })}</p>}
                  <Needs refs={[m.a, m.b]} />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {proposal.stories.length > 0 && (
        <section>
          <h2 className="section-title">{t('stories')}</h2>
          <ul className="tell-items">
            {proposal.stories.map((s, i) => {
              const decision = d.stories[i]
              const usable = s.about.length > 0 && ticked(...s.about)
              const names = s.about.map(nameOf).join(', ')
              return (
                <li key={i} className={decision.include && usable ? 'tell-item' : 'tell-item off'}>
                  <div className="tell-head">
                    <label className="tell-check">
                      <input
                        type="checkbox"
                        checked={decision.include && usable}
                        disabled={!usable}
                        onChange={(e) => update('stories', i, { include: e.target.checked })}
                        aria-label={t('includeItem', { item: decision.title || names })}
                      />
                      <strong>{t('storyAbout', { names })}</strong>
                      {s.toldBy && <span className="muted">{t('toldBy', { name: nameOf(s.toldBy) })}</span>}
                    </label>
                  </div>
                  <div className="tell-fields-row">
                    <label>
                      {t('use')}
                      <select
                        value={decision.use}
                        onChange={(e) => update('stories', i, { use: e.target.value as 'memory' | 'article' })}
                      >
                        <option value="memory">{t('uses.memory')}</option>
                        <option value="article">{t('uses.article', { name: nameOf(s.about[0] ?? '') })}</option>
                      </select>
                    </label>
                    {decision.use === 'memory' && (
                      <>
                        <label>
                          {t('title')}
                          <input value={decision.title} onChange={(e) => update('stories', i, { title: e.target.value })} />
                        </label>
                        <label>
                          {t('when')}
                          <input value={decision.occurredOn} onChange={(e) => update('stories', i, { occurredOn: e.target.value })} />
                        </label>
                      </>
                    )}
                  </div>
                  <label>
                    {t('text')}
                    <textarea rows={4} value={decision.text} onChange={(e) => update('stories', i, { text: e.target.value })} />
                  </label>
                  <Quote text={s.quote} label={t('quote')} />
                  {s.uncertain && <p className="tell-flag">{t('uncertain', { note: s.uncertain })}</p>}
                  <Needs refs={s.about} />
                </li>
              )
            })}
          </ul>
          {hasSource && (
            <label className="inline tell-attach">
              <input
                type="checkbox"
                checked={d.attachSource}
                onChange={(e) => setD((prev) => ({ ...prev, attachSource: e.target.checked }))}
              />
              <span>
                {t('attachSource')} <span className="hint">{t('attachSourceHint')}</span>
              </span>
            </label>
          )}
        </section>
      )}

      {!empty && (
        <form action={action} className="tell-apply">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="decisions" value={JSON.stringify(d)} />
          <input type="hidden" name="proposal" value={stamp} />
          {live.errors.length === 0 && <p>{t('willApply', { count: live.records })}</p>}
          {(live.errors.length > 0 || state.errors.length > 0) && (
            <div className="notice error" role="alert">
              <strong>{t('fixFirst')}</strong>
              <ul>
                {[...new Set([...live.errors, ...state.errors])].map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          {live.warnings.length > 0 && (
            <div className="notice pending">
              <ul>
                {live.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="form-actions">
            <button type="submit" className="button" disabled={pending || live.errors.length > 0}>
              {/* As wide as its longer label, so "Applying…" doesn't shrink it. */}
              <span className="button-labels">
                <span aria-hidden={pending} data-hidden={pending || undefined}>
                  {t('apply')}
                </span>
                <span aria-hidden={!pending} data-hidden={!pending || undefined}>
                  {t('applying')}
                </span>
              </span>
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
