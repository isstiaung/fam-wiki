import type { Payload, Where } from 'payload'

import { toFuzzyDate } from '@/lib/family/load'
import type { FuzzyDate } from '@/lib/family/types'
import type { Entry, Person } from '@/payload-types'

export interface PersonHit {
  id: string
  slug: string
  displayName: string
  nicknames: string[]
  birth: FuzzyDate | null
}

export interface TextHit {
  kind: 'memory' | 'news' | 'photo' | 'article' | 'file'
  title: string
  snippet: string
  /** Pages it appears on. */
  people: { name: string; slug: string }[]
  anchor?: string
  /** Its own page, for a photo (which may not have anyone tagged). */
  href?: string
}

const published: Where = { _status: { equals: 'published' } }

/** ~160 characters around the first match. */
export function snippet(text: string, query: string, radius = 70): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = flat.toLowerCase().indexOf(query.toLowerCase())
  if (at < 0) return flat.slice(0, radius * 2) + (flat.length > radius * 2 ? '…' : '')
  const start = Math.max(0, at - radius)
  const end = Math.min(flat.length, at + query.length + radius)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

const subjectsOf = (subjects: (number | Person)[] | null | undefined) =>
  (subjects ?? []).flatMap((s) =>
    typeof s === 'object' && s._status === 'published'
      ? [{ name: s.displayName ?? '?', slug: s.slug ?? '' }]
      : [],
  )

/** Photos have their own page; posts are found on their people's pages. */
const photoLink = (e: Entry) => (e.type === 'photo' ? { href: `/photos/${e.id}` } : { anchor: `entry-${e.id}` })

/**
 * Search names and nicknames, memories and news, articles, and text read
 * from files (Claude extraction, voice note and video transcripts). Simple
 * substring matching is plenty at family scale; FTS5 can replace it if
 * transcripts pile up enough to make it slow.
 */
export async function search(payload: Payload, raw: string) {
  const q = raw.trim().slice(0, 100)
  if (q.length < 2) return { query: q, people: [] as PersonHit[], text: [] as TextHit[] }
  const like = (field: string) => ({ [field]: { like: q } })

  const [people, entries, articles, media] = await Promise.all([
    payload.find({
      collection: 'people',
      where: {
        and: [
          published,
          { or: [like('displayName'), like('givenName'), like('familyName'), like('nicknames.name')] },
        ],
      },
      limit: 30,
      depth: 0,
      sort: 'displayName',
    }),
    payload.find({
      collection: 'entries',
      where: { and: [published, { or: [like('title'), like('body')] }] },
      limit: 30,
      depth: 1,
      sort: '-createdAt',
    }),
    payload.find({
      collection: 'articles',
      where: { and: [published, like('searchText')] },
      limit: 20,
      depth: 1,
    }),
    payload.find({
      collection: 'media',
      where: {
        or: [like('extractedText'), like('description'), like('transcript'), like('transcriptClean'), like('alt')],
      },
      limit: 30,
      depth: 0,
    }),
  ])

  // Files are found through the published entries they're attached to. Show
  // the tidied transcript unless only Whisper's raw one has the match.
  const has = (text?: string | null) => Boolean(text?.toLowerCase().includes(q.toLowerCase()))
  const mediaText = new Map(
    media.docs.map((m) => {
      const transcript = [m.transcriptClean, m.transcript].find(has) ?? (m.transcriptClean || m.transcript)
      return [m.id, [m.description, m.extractedText, transcript, m.alt].filter(Boolean).join(' ')]
    }),
  )
  const withMedia = mediaText.size
    ? await payload.find({
        collection: 'entries',
        where: { and: [published, { media: { in: [...mediaText.keys()] } }] },
        limit: 30,
        depth: 1,
      })
    : { docs: [] as Entry[] }

  const text: TextHit[] = [
    ...entries.docs.map((e) => ({
      kind: e.type,
      title: e.title || (e.type === 'memory' ? 'A memory' : e.type === 'photo' ? 'A photo' : 'News'),
      snippet: snippet([e.title, e.body].filter(Boolean).join(' — '), q),
      people: subjectsOf(e.subjects as (number | Person)[]),
      ...photoLink(e),
    })),
    ...articles.docs.flatMap((a) => {
      const person = typeof a.person === 'object' ? a.person : undefined
      return person
        ? [{
            kind: 'article' as const,
            title: a.label ?? 'Article',
            snippet: snippet(a.searchText ?? '', q),
            people: [{ name: person.displayName ?? '?', slug: person.slug ?? '' }],
          }]
        : []
    }),
    ...withMedia.docs.map((e) => {
      const ids = (e.media ?? []).map((m) => (typeof m === 'object' ? m.id : m))
      const found = ids.map((id) => mediaText.get(id)).find(Boolean) ?? ''
      return {
        kind: e.type === 'photo' ? ('photo' as const) : ('file' as const),
        title: e.title || (e.type === 'photo' ? 'A photo' : 'A file'),
        snippet: snippet(found, q),
        people: subjectsOf(e.subjects as (number | Person)[]),
        ...photoLink(e),
      }
    }),
  ]

  return {
    query: q,
    people: people.docs.map(
      (p): PersonHit => ({
        id: String(p.id),
        slug: p.slug ?? String(p.id),
        displayName: p.displayName ?? '?',
        nicknames: (p.nicknames ?? []).map((n) => n.name),
        birth: toFuzzyDate(p.birth),
      }),
    ),
    text,
  }
}
