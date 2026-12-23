import { redirect } from 'next/navigation.js'

import type { SavedAs } from '@/lib/moderation'
import type { Viewer } from '@/lib/viewer'

// Shared by the server actions. Form data is untrusted input: read it through
// these, and whitelist what reaches the database.

export const text = (formData: FormData, name: string, max = 20_000) =>
  String(formData.get(name) ?? '')
    // Browsers send line breaks in form values as CR LF.
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max)

/** Numeric ids only, for a field that may repeat. */
export const ids = (formData: FormData, name: string) =>
  formData
    .getAll(name)
    .map(String)
    .filter((v) => /^\d+$/.test(v))

export const firstId = (formData: FormData, name: string): string | undefined => ids(formData, name)[0]

export const oneOf = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  (options as readonly string[]).includes(value) ? (value as T) : fallback

/** Back to the form with a message (redirect() throws, so call it outside try). */
export function fail(path: string, message: string): never {
  const sep = path.includes('?') ? '&' : '?'
  redirect(`${path}${sep}error=${encodeURIComponent(message)}`)
}

/** An admin ticked "Send to the review queue instead" (see PublishChoice). */
export const askedForReview = (formData: FormData) => formData.get('review') === 'on'

/** The query for the page a change returns to, which picks its message (person.submitted etc.). */
export function savedQuery(kind: 'entry' | 'article' | 'details' | 'person', saved: SavedAs): string {
  if (saved === 'draft') return `submitted=${kind}`
  if (saved === 'published') return `published=${kind}`
  return `queued=${saved}`
}

/** `path` with these media ids as its `media` query, the way "Share a memory" takes them. */
export function withMedia(path: string, mediaIds: number[]): string {
  if (!mediaIds.length) return path
  const url = new URL(path, 'http://family.invalid')
  url.searchParams.set('media', mediaIds.join(','))
  return url.pathname + url.search
}

/** Published people only — members can't attach anything to someone pending review. */
export async function publishedPeople(viewer: Viewer, personIds: string[]) {
  if (!personIds.length) return []
  const found = await viewer.payload.find({
    collection: 'people',
    where: { and: [{ id: { in: personIds } }, { _status: { equals: 'published' } }] },
    pagination: false,
    depth: 0,
    select: { slug: true, displayName: true },
  })
  return found.docs
}

export async function publishedPerson(viewer: Viewer, id: string | undefined) {
  return (await publishedPeople(viewer, id ? [id] : []))[0]
}
