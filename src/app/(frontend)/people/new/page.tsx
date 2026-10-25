import '../../forms.css'

import Link from 'next/link'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice } from '../../components'
import { PersonFields } from '../../PersonFields'
import { Shell } from '../../shell/Shell'
import { proposeRelative } from '../../treeActions'

export const metadata = { title: 'Add someone' }

const RELATIONS = [
  ['child', 'their child'],
  ['parent', 'their parent'],
  ['sibling', 'their brother or sister'],
  ['partner', 'their husband, wife or partner'],
] as const

/** Add a relative of someone already in the tree. */
export default async function NewPersonPage({ searchParams }: PageProps<'/people/new'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/people/new', query))
  const index = await loadPeopleIndex(viewer.payload)
  const people = [...index.values()]
  const relative = typeof query.relative === 'string' ? query.relative : ''
  const relation = typeof query.relation === 'string' ? query.relation : 'child'
  // A red [[link]] to someone not in the tree yet brings their name along.
  const name = typeof query.name === 'string' ? query.name : ''
  const back = currentPath('/people/new', { relative, relation, name: name || undefined })
  const of = index.get(relative)

  return (
    <Shell viewer={viewer} path={currentPath('/people/new', query)} active="new-person">
      {of && (
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link href="/people">Everyone</Link> / <Link href={`/p/${of.slug}`}>{of.displayName}</Link> / Add a
          relative
        </nav>
      )}
      <h1 className="page-title">{name ? `Add ${name}` : 'Add a relative'}</h1>
      <p className="lede form-intro">
        Everyone joins the tree through someone already in it. An admin checks new people before they appear.
      </p>
      <Notice error={query.error} />

      <div className="form-layout">
        <form action={proposeRelative} className="form">
          <input type="hidden" name="back" value={back} />

          <section className="form-section">
            <h2>How they’re related</h2>
            <div className="field-grid">
              <label>
                Related to
                <select name="relative" required defaultValue={relative}>
                  <option value="" disabled>
                    Choose someone
                  </option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                They are
                <select name="relation" defaultValue={relation}>
                  {RELATIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>
                  Parent link <span className="optional">(for a child, parent or sibling)</span>
                </span>
                <select name="kind" defaultValue="biological">
                  <option value="biological">By birth</option>
                  <option value="adoptive">Adopted</option>
                  <option value="step">Step</option>
                  <option value="guardian">Guardian</option>
                </select>
              </label>
              <label>
                <span>
                  Other parent <span className="optional">(for a child, optional)</span>
                </span>
                <select name="otherParent" defaultValue="">
                  <option value="">Nobody else</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="form-section">
            <h2>Who are they?</h2>
            <label>
              Someone already in the tree
              <span className="hint">Linking two people who are both in the tree? Choose them here and skip the rest.</span>
              <select name="existing" defaultValue="">
                <option value="">No, someone new (fill in below)</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <PersonFields person={name ? { givenName: name } : undefined} />

          <div className="form-actions">
            <button type="submit" className="button">
              Send for review
            </button>
            <Link href={of ? `/p/${of.slug}` : '/people'}>Cancel</Link>
          </div>
        </form>

        <aside className="form-aside" aria-label="Tips">
          <h2>Only know part of it?</h2>
          <p>Add what you know. A first name and roughly when they were born is enough; others can fill in the rest.</p>
          <h2>Don’t know their name?</h2>
          <p>Tick “We don’t know their name”. It keeps their place in the tree so their children and grandchildren connect.</p>
          <h2>Adopted, step or guardian</h2>
          <p>Choose the parent link that fits. The family sees a simple view of the tree; admins see every link.</p>
        </aside>
      </div>
    </Shell>
  )
}
