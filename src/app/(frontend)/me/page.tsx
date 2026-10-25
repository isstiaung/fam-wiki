import React from 'react'

import { loadPeopleIndex, refId } from '@/lib/family/load'
import { pendingChanges } from '@/lib/moderation'
import { currentPath, requireViewer } from '@/lib/viewer'
import { setKinshipLanguage } from '../actions'
import { Notice, TopBar } from '../components'
import { claimPerson } from '../treeActions'

export default async function MePage({ searchParams }: PageProps<'/me'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/me', query))
  const [pending, index] = await Promise.all([
    pendingChanges(viewer.payload, { submittedBy: viewer.user.id }),
    loadPeopleIndex(viewer.payload),
  ])
  const me = viewer.personId ? index.get(viewer.personId) : undefined
  const requested = index.get(refId(viewer.user.requestedPerson) ?? '')

  return (
    <>
      <TopBar language={viewer.language} path={currentPath('/me', query)} />
      <h1>My submissions</h1>
      <Notice
        error={query.error}
        message={
          query.saved === '1'
            ? 'Saved.'
            : query.claimed === '1'
              ? 'Thanks! An admin will confirm who you are.'
              : undefined
        }
      />

      <h2>In the family tree</h2>
      {me ? (
        <p>
          You are <a href={`/p/${me.slug}`}>{me.displayName}</a>.
        </p>
      ) : requested ? (
        <p className="muted">
          You said you’re {requested.displayName} — waiting for an admin to confirm.
        </p>
      ) : (
        <form action={claimPerson} className="stack">
          <label>
            Find yourself so we can show how everyone is related to you
            <select name="person" required defaultValue="">
              <option value="" disabled>
                Choose who you are
              </option>
              {[...index.values()].map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">This is me</button>
          <p className="muted">
            Not in the tree yet? <a href="/people/new">Add yourself</a> as someone’s relative.
          </p>
        </form>
      )}

      <h2>Waiting for review ({pending.length})</h2>
      {pending.length === 0 ? (
        <p className="muted">Nothing waiting.</p>
      ) : (
        <ul className="people">
          {pending.map((c) => (
            <li key={`${c.collection}-${c.id}`}>
              <span className="row">
                <span>
                  <span className="person-name">{c.title}</span>
                  <span className="person-meta"> · {c.collectionLabel}</span>
                </span>
                <span className="person-label">{c.isNew ? 'new' : 'edit'}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2>Relationship labels</h2>
      <form action={setKinshipLanguage} className="stack">
        <label>
          Show how people are related to me in
          <select name="language" defaultValue={viewer.user.kinshipLanguage ?? 'en'}>
            <option value="en">English</option>
            <option value="ta">தமிழ் (Tamil)</option>
            <option value="te">తెలుగు (Telugu)</option>
            <option value="hi">हिन्दी (Hindi)</option>
          </select>
        </label>
        <button type="submit">Save</button>
      </form>
    </>
  )
}
