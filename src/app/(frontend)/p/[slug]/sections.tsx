import { RichText } from '@payloadcms/richtext-lexical/react'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import Link from 'next/link'
import React from 'react'

import type { CommentView, EntryView, MediaView, MessageView } from '@/lib/content'
import { formatDay } from '@/lib/dates'
import { formatFuzzyDate } from '@/lib/family/format'
import { addComment, postDiscussion } from '../../actions'

export function ArticleSection({
  article,
  editHref,
}: {
  article: SerializedEditorState | null
  editHref: string
}) {
  return (
    <section>
      <h2>About</h2>
      {article ? (
        <div className="article">
          <RichText data={article} />
        </div>
      ) : (
        <p className="muted">Nobody has written about them yet.</p>
      )}
      <p>
        <Link href={editHref}>{article ? 'Edit' : 'Start writing'}</Link>
      </p>
    </section>
  )
}

function MediaItem({ media }: { media: MediaView }) {
  switch (media.kind) {
    case 'photo':
      // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
      return <img src={media.url} alt={media.alt ?? ''} loading="lazy" />
    case 'audio':
      return <audio controls preload="metadata" src={media.url} />
    case 'video':
      return <video controls preload="metadata" src={media.url} />
    default:
      return (
        <a href={media.url} target="_blank" rel="noreferrer">
          📄 {media.filename}
        </a>
      )
  }
}

function Comment({
  comment,
  entryId,
  back,
  canReply,
}: {
  comment: CommentView
  entryId: number
  back: string
  canReply: boolean
}) {
  return (
    <li className={comment.hidden ? 'hidden-item' : undefined}>
      <p>
        <strong>{comment.author}</strong> <span className="muted">{formatDay(comment.createdAt)}</span>
        {comment.hidden && <span className="muted"> · hidden from members</span>}
      </p>
      <p className="pre">{comment.body}</p>
      {comment.replies.length > 0 && (
        <ul className="comments">
          {comment.replies.map((r) => (
            <Comment key={r.id} comment={r} entryId={entryId} back={back} canReply={false} />
          ))}
        </ul>
      )}
      {canReply && (
        <details>
          <summary>Reply</summary>
          <CommentForm entryId={entryId} parentId={comment.id} back={back} />
        </details>
      )}
    </li>
  )
}

function CommentForm({ entryId, parentId, back }: { entryId: number; parentId?: number; back: string }) {
  return (
    <form action={addComment} className="stack">
      <input type="hidden" name="entry" value={entryId} />
      {parentId && <input type="hidden" name="parent" value={parentId} />}
      <input type="hidden" name="back" value={back} />
      <textarea name="body" rows={2} required placeholder="Add a comment" />
      <button type="submit">{parentId ? 'Reply' : 'Comment'}</button>
    </form>
  )
}

export function EntryCard({ entry, back }: { entry: EntryView; back: string }) {
  const when =
    entry.type === 'memory'
      ? (formatFuzzyDate(entry.occurredOn) ?? 'Date unknown')
      : formatDay(entry.createdAt)
  const kind = entry.type === 'memory' ? 'memory' : 'news'
  return (
    <article className="entry" id={`entry-${entry.id}`}>
      {entry.pending && <p className="notice">Waiting for an admin to approve — only you can see this.</p>}
      <p className="muted">
        {when} ·{' '}
        {entry.source ? (
          <>
            <Link href={`/p/${entry.source.slug}`}>{entry.source.name}</Link>’s {kind} · shared by{' '}
            {entry.sharedBy}
          </>
        ) : (
          <>Shared by {entry.sharedBy}</>
        )}
      </p>
      {entry.title && <h3>{entry.title}</h3>}
      {entry.body && <p className="pre">{entry.body}</p>}
      {entry.media.length > 0 && (
        <div className="media">
          {entry.media.map((m) => (
            <MediaItem key={m.id} media={m} />
          ))}
        </div>
      )}
      {!entry.pending && (
        <>
          {entry.comments.length > 0 && (
            <ul className="comments">
              {entry.comments.map((c) => (
                <Comment key={c.id} comment={c} entryId={entry.id} back={back} canReply />
              ))}
            </ul>
          )}
          <CommentForm entryId={entry.id} back={back} />
        </>
      )}
    </article>
  )
}

export function Discussion({ personId, messages }: { personId: string; messages: MessageView[] }) {
  return (
    <section id="discussion">
      <h2>Discussion</h2>
      {messages.length === 0 && <p className="muted">No messages yet.</p>}
      <ul className="comments">
        {messages.map((m) => (
          <li key={m.id} className={m.hidden ? 'hidden-item' : undefined}>
            <p>
              <strong>{m.author}</strong> <span className="muted">{formatDay(m.createdAt)}</span>
              {m.hidden && <span className="muted"> · hidden from members</span>}
            </p>
            <p className="pre">{m.body}</p>
          </li>
        ))}
      </ul>
      <form action={postDiscussion} className="stack">
        <input type="hidden" name="person" value={personId} />
        <textarea name="body" rows={3} required placeholder="Say something about them" />
        <button type="submit">Post</button>
      </form>
    </section>
  )
}
