import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Notice, TopBar } from '../../../components'
import { PersonFields } from '../../../PersonFields'
import { proposePersonEdit } from '../../../treeActions'

/** Propose changes to someone's details. */
export default async function PersonDetailsPage({ params, searchParams }: PageProps<'/p/[slug]/details'>) {
  const { slug } = await params
  const query = await searchParams
  const path = `/p/${slug}/details`
  const viewer = await requireViewer(currentPath(path, query))

  // Only people already in the tree; then start from their latest version,
  // including any pending edit.
  const index = await loadPeopleIndex(viewer.payload)
  if (![...index.values()].some((p) => p.slug === slug)) notFound()
  const found = await viewer.payload.find({
    collection: 'people',
    where: { slug: { equals: slug } },
    draft: true,
    limit: 1,
    depth: 0,
  })
  const person = found.docs[0]
  if (!person) notFound()

  return (
    <>
      <TopBar language={viewer.language} path={currentPath(path, query)} />
      <h1>Edit {person.displayName}</h1>
      <Notice error={query.error} />
      {person._status !== 'published' && (
        <p className="notice">There’s an edit waiting for review — you’re editing on top of it.</p>
      )}
      <form action={proposePersonEdit} className="stack">
        <input type="hidden" name="person" value={person.id} />
        <PersonFields person={person} full />
        <div>
          <button type="submit">Send for review</button> <Link href={`/p/${slug}`}>Cancel</Link>
        </div>
      </form>
    </>
  )
}
