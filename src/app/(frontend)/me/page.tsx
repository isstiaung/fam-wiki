import '../forms.css'

import Link from 'next/link'
import React from 'react'

import { formatDay } from '@/lib/dates'
import { loadPeopleIndex, refId } from '@/lib/family/load'
import { LANGUAGE_NAMES, LANGUAGES } from '@/lib/family/kinship/terms'
import { pendingChanges } from '@/lib/moderation'
import { currentPath, requireViewer } from '@/lib/viewer'
import { setKinshipLanguage } from '../actions'
import { Avatar, Notice } from '../components'
import { Shell } from '../shell/Shell'
import { claimPerson } from '../treeActions'

export const metadata = { title: 'Your account' }

/** English names alongside the native ones, so everyone can find their language. */
const IN_ENGLISH: Record<string, string> = { ta: 'Tamil', te: 'Telugu', hi: 'Hindi' }

export default async function MePage({ searchParams }: PageProps<'/me'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/me', query))
  const [pending, index] = await Promise.all([
    pendingChanges(viewer.payload, { submittedBy: viewer.user.id }),
    loadPeopleIndex(viewer.payload),
  ])
  const me = viewer.personId ? index.get(viewer.personId) : undefined
  const requested = index.get(refId(viewer.user.requestedPerson) ?? '')
  const name = viewer.user.name || me?.displayName || 'Your account'

  return (
    <Shell viewer={viewer} path={currentPath('/me', query)} active="me" narrow>
      <div className="person-header">
        <Avatar name={name} photoUrl={me?.photoUrl} />
        <div>
          <h1 className="page-title">{name}</h1>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            {viewer.role === 'admin' ? 'Family admin' : 'Family member'}
          </p>
        </div>
      </div>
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

      <section className="form-section" style={{ marginTop: 28 }}>
        <h2>In the family tree</h2>
        {me ? (
          <p style={{ margin: 0 }}>
            You are <Link href={`/p/${me.slug}`}>{me.displayName}</Link>. Relationship names across the wiki are
            worked out from here.
          </p>
        ) : requested ? (
          <p className="notice pending" style={{ margin: 0 }}>
            You said you’re {requested.displayName}. Waiting for an admin to confirm.
          </p>
        ) : (
          <form action={claimPerson} className="stack">
            <label>
              Find yourself in the tree
              <span className="hint">Then every page can show how that person is related to you.</span>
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
            <div className="form-actions">
              <button type="submit" className="button">
                This is me
              </button>
              <span className="muted small">
                Not in the tree yet? <Link href="/people/new">Add yourself</Link> as someone’s relative.
              </span>
            </div>
          </form>
        )}
      </section>

      <section className="form-section" style={{ marginTop: 36 }}>
        <h2>Waiting for review</h2>
        {pending.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Nothing of yours is waiting for an admin.
          </p>
        ) : (
          <>
            <p className="hint">
              {pending.length === 1 ? 'One change' : `${pending.length} changes`} you sent, waiting for an admin.
            </p>
            <ul className="history">
              {pending.map((c) => (
                <li key={`${c.collection}-${c.id}`}>
                  <span className="status">{c.isNew ? 'New' : 'Edit'}</span>
                  <strong>{c.title}</strong>
                  <span className="muted">{c.collectionLabel}</span>
                  <time className="muted small" dateTime={c.updatedAt} style={{ marginLeft: 'auto' }}>
                    {formatDay(c.updatedAt)}
                  </time>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="form-section" style={{ marginTop: 36 }}>
        <h2>Relationship names</h2>
        <form action={setKinshipLanguage} className="stack">
          <label>
            Show how people are related to me in
            <select name="language" defaultValue={viewer.user.kinshipLanguage ?? 'en'}>
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {IN_ENGLISH[lang] ? `${LANGUAGE_NAMES[lang]} (${IN_ENGLISH[lang]})` : LANGUAGE_NAMES[lang]}
                </option>
              ))}
            </select>
          </label>
          <div>
            <button type="submit" className="button">
              Save
            </button>
          </div>
        </form>
      </section>
    </Shell>
  )
}
