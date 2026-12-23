import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'

import { notHidden } from '@/collections/Comments'
import { chunks } from '@/lib/chunks'
import { dateRange } from '@/lib/family/fuzzyDate'
import { toFuzzyDate } from '@/lib/family/load'
import { isPending } from '@/lib/moderation'
import type { FuzzyDate } from '@/lib/family/types'
import type { Viewer } from '@/lib/viewer'
import type { Comment, DiscussionMessage, Entry, Media, Person, User } from '@/payload-types'

export interface MediaView {
  id: number
  url: string
  kind: 'photo' | 'audio' | 'video' | 'document'
  filename: string
  alt?: string | null
  /** A photo's size, so the page keeps its space before it loads. */
  width?: number | null
  height?: number | null
  extractedText?: string | null
  /** The tidied transcript of a voice note or video, else Whisper's own. */
  transcript?: string | null
}

export interface CommentView {
  id: number
  body: string
  author: string
  createdAt: string
  hidden: boolean
  replies: CommentView[]
}

export interface EntryView {
  id: number
  type: 'news' | 'memory'
  title?: string | null
  body?: string | null
  occurredOn: FuzzyDate | null
  createdAt: string
  /** The viewer's own submission, waiting for review. */
  pending: boolean
  source?: { name: string; slug: string }
  sharedBy: string
  media: MediaView[]
  comments: CommentView[]
}

export interface MessageView {
  id: number
  body: string
  author: string
  createdAt: string
  hidden: boolean
}

/** How we show a family member: their name, never their email. */
export const displayUser = (user: number | User | null | undefined) =>
  user && typeof user === 'object' && user.name ? user.name : 'A family member'

const toMedia = (m: number | Media): MediaView[] =>
  typeof m === 'object' && m.url
    ? [
        {
          id: m.id,
          url: m.url,
          kind: (m.kind ?? 'document') as MediaView['kind'],
          filename: m.filename ?? 'file',
          alt: m.alt,
          width: m.width,
          height: m.height,
          extractedText: m.extractedText,
          transcript: m.transcriptClean || m.transcript,
        },
      ]
    : []

function threads(comments: Comment[]): Map<number, CommentView[]> {
  const views = new Map<number, CommentView>()
  for (const c of comments) {
    views.set(c.id, {
      id: c.id,
      body: c.body,
      author: displayUser(c.author),
      createdAt: c.createdAt,
      hidden: Boolean(c.hidden),
      replies: [],
    })
  }
  const byEntry = new Map<number, CommentView[]>()
  for (const c of comments) {
    const view = views.get(c.id)!
    const parentId = typeof c.parent === 'object' ? c.parent?.id : c.parent
    const parent = parentId ? views.get(parentId) : undefined
    if (parent) {
      parent.replies.push(view)
    } else {
      const entryId = typeof c.entry === 'object' ? c.entry.id : c.entry
      byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), view])
    }
  }
  return byEntry
}

/** Memories in the order they happened (undated last); news newest first. */
export function sortEntries(entries: EntryView[]) {
  const when = (e: EntryView) => (e.occurredOn ? (dateRange(e.occurredOn)?.[0] ?? Infinity) : Infinity)
  return {
    memories: entries.filter((e) => e.type === 'memory').sort((a, b) => when(a) - when(b)),
    news: entries
      .filter((e) => e.type === 'news')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  }
}

export async function loadPersonContent(viewer: Viewer, personId: string) {
  const { payload, user } = viewer
  // Read with full access so authors' names populate (members can't read
  // other accounts), and filter hidden messages here instead.
  const hiddenFilter = viewer.role === 'admin' ? [] : [notHidden]

  const [articles, entries, messages] = await Promise.all([
    payload.find({
      collection: 'articles',
      where: { and: [{ person: { equals: personId } }, { _status: { equals: 'published' } }] },
      limit: 1,
      depth: 0,
    }),
    payload.find({
      collection: 'entries',
      where: {
        and: [
          { subjects: { in: [personId] } },
          // Photos have their own gallery (src/lib/photos.ts).
          { type: { not_equals: 'photo' } },
          {
            or: [
              { _status: { equals: 'published' } },
              {
                and: [{ _status: { equals: 'draft' } }, { submittedBy: { equals: user.id } }],
              },
            ],
          },
        ],
      },
      pagination: false,
      depth: 1,
    }),
    payload.find({
      collection: 'discussion-messages',
      where: { and: [{ person: { equals: personId } }, ...hiddenFilter] },
      sort: 'createdAt',
      pagination: false,
      depth: 1,
    }),
  ])

  const comments: Comment[] = []
  for (const part of chunks(entries.docs.map((e) => e.id))) {
    const found = await payload.find({
      collection: 'comments',
      where: { and: [{ entry: { in: part } }, ...hiddenFilter] },
      sort: 'createdAt',
      pagination: false,
      depth: 1,
    })
    comments.push(...found.docs)
  }
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const commentsByEntry = threads(comments)

  const entryViews = entries.docs.map((e: Entry): EntryView => {
    const source = typeof e.sourcePerson === 'object' ? (e.sourcePerson as Person) : undefined
    return {
      id: e.id,
      type: e.type as EntryView['type'], // photos are left out above
      title: e.title,
      body: e.body,
      occurredOn: toFuzzyDate(e.occurredOn),
      createdAt: e.createdAt,
      pending: isPending(e),
      source: source ? { name: source.displayName ?? '?', slug: source.slug ?? '' } : undefined,
      sharedBy: displayUser(e.submittedBy),
      media: (e.media ?? []).flatMap(toMedia),
      comments: e._status === 'published' ? (commentsByEntry.get(e.id) ?? []) : [],
    }
  })

  return {
    article: (articles.docs[0]?.body as SerializedEditorState | null | undefined) ?? null,
    ...sortEntries(entryViews),
    discussion: messages.docs.map(
      (m: DiscussionMessage): MessageView => ({
        id: m.id,
        body: m.body,
        author: displayUser(m.author),
        createdAt: m.createdAt,
        hidden: Boolean(m.hidden),
      }),
    ),
  }
}
