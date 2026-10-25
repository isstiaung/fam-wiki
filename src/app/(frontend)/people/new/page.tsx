import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice, TopBar } from '../../components'
import { PersonFields } from '../../PersonFields'
import { proposeRelative } from '../../treeActions'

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
  const people = [...(await loadPeopleIndex(viewer.payload)).values()]
  const relative = typeof query.relative === 'string' ? query.relative : ''
  const relation = typeof query.relation === 'string' ? query.relation : 'child'
  const back = currentPath('/people/new', { relative, relation })

  return (
    <>
      <TopBar language={viewer.language} path={currentPath('/people/new', query)} />
      <h1>Add a relative</h1>
      <Notice error={query.error} />
      <p className="muted">An admin will check it before it appears in the tree.</p>

      <form action={proposeRelative} className="stack">
        <input type="hidden" name="back" value={back} />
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
          Parent link (for a child, parent or sibling)
          <select name="kind" defaultValue="biological">
            <option value="biological">By birth</option>
            <option value="adoptive">Adopted</option>
            <option value="step">Step</option>
            <option value="guardian">Guardian</option>
          </select>
        </label>
        <label>
          Other parent (for a child, optional)
          <select name="otherParent" defaultValue="">
            <option value="">—</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="stack">
          <legend>Who are they?</legend>
          <label>
            Someone already in the tree
            <select name="existing" defaultValue="">
              <option value="">No — someone new (fill in below)</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </label>
          <PersonFields />
        </fieldset>

        <button type="submit">Send for review</button>
      </form>
    </>
  )
}
