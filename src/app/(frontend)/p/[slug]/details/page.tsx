import '../../../forms.css'

import Link from 'next/link'
import { notFound } from 'next/navigation.js'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar, Notice } from '../../../components'
import { FileInput } from '../../../FileInput'
import { PersonFields } from '../../../PersonFields'
import { Shell } from '../../../shell/Shell'
import { proposePersonEdit } from '../../../treeActions'

export const metadata = { title: 'Edit details' }

/** Propose changes to someone's details. */
export default async function PersonDetailsPage({ params, searchParams }: PageProps<'/p/[slug]/details'>) {
  const { slug } = await params
  const query = await searchParams
  const path = `/p/${slug}/details`
  const viewer = await requireViewer(currentPath(path, query))

  // Only people already in the tree; then start from their latest version,
  // including any pending edit.
  const summary = [...(await loadPeopleIndex(viewer.payload)).values()].find((p) => p.slug === slug)
  if (!summary) notFound()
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
    <Shell viewer={viewer} path={currentPath(path, query)}>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/people">Everyone</Link> / <Link href={`/p/${slug}`}>{summary.displayName}</Link> / Edit details
      </nav>
      <h1 className="page-title">{person.displayName}’s details</h1>
      <p className="lede form-intro">Change anything that’s wrong or missing. An admin checks it before it goes live.</p>
      <Notice error={query.error} />
      {person._status !== 'published' && (
        <p className="notice pending">There’s an edit waiting for review. You’re editing on top of it.</p>
      )}

      <div className="form-layout">
        <form action={proposePersonEdit} className="form" encType="multipart/form-data">
          <input type="hidden" name="person" value={person.id} />

          <section className="form-section">
            <h2>Photo</h2>
            <div className="photo-field">
              <Avatar name={summary.displayName} photoUrl={summary.photoUrl} />
              <label>
                <span>
                  Photo <span className="optional">(optional)</span>
                </span>
                <span className="hint">
                  {summary.photoUrl ? 'Choose a new one to replace it.' : 'A clear photo of their face works best.'}
                </span>
                <FileInput name="photo" accept="image/*" />
              </label>
            </div>
          </section>

          <PersonFields person={person} full />

          <div className="form-actions">
            <button type="submit" className="button">
              Send for review
            </button>
            <Link href={`/p/${slug}`}>Cancel</Link>
          </div>
        </form>

        <aside className="form-aside" aria-label="Tips">
          <h2>Who sees this</h2>
          <p>Only the family can see this. Phone and email show on their page while they’re living.</p>
          <h2>Their story</h2>
          <p>
            For anything longer than a fact, <Link href={`/p/${slug}/edit`}>edit their article</Link> or{' '}
            <Link href={`/add?person=${person.id}`}>share a memory</Link>.
          </p>
        </aside>
      </div>
    </Shell>
  )
}
