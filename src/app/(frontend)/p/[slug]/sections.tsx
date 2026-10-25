import { FileText } from 'lucide-react'
import Link from 'next/link'
import React from 'react'

import type { CommentView, EntryView, MediaView, MessageView } from '@/lib/content'
import { formatDay } from '@/lib/dates'
import { formatFuzzyDate } from '@/lib/family/format'
import { addComment, postDiscussion } from '../../actions'
import { Avatar } from '../../components'

/** What was said in a voice note or video, for reading and skimming. */
function Transcript({ text }: { text?: string | null }) {
  if (!text) return null
  return (
    <details className="transcript">
      <summary>
        Transcript <span className="muted">· machine-transcribed, may have mistakes</span>
      </summary>
      <p className="pre">{text}</p>
    </details>
  )
}

function MediaItem({ media }: { media: MediaView }) {
  switch (media.kind) {
    case 'photo':
      // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
      return <img src={media.url} alt={media.alt ?? ''} loading="lazy" />
    case 'audio':
      return (
        <div>
          <audio controls preload="metadata" src={media.url} />
          <Transcript text={media.transcript} />
        </div>
      )
    case 'video':
      return (
        <div>
          <video controls preload="metadata" src={media.url} />
          <Transcript text={media.transcript} />
        </div>
      )
    default:
      return (
        <a className="file-link" href={media.url} target="_blank" rel="noreferrer">
          <FileText size={16} aria-hidden="true" />
          {media.filename}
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
      <div className="comment-head">
        <Avatar name={comment.author} size="tiny" />
        <strong>{comment.author}</strong>
        <span className="muted">{formatDay(comment.createdAt)}</span>
        {comment.hidden && <span className="muted">(hidden from members)</span>}
      </div>
      <p className="comment-body pre">{comment.body}</p>
      {comment.replies.length > 0 && (
        <ul className="comments">
          {comment.replies.map((r) => (
            <Comment key={r.id} comment={r} entryId={entryId} back={back} canReply={false} />
          ))}
        </ul>
      )}
      {canReply && (
        <details className="reply">
          <summary>Reply</summary>
          <CommentForm entryId={entryId} parentId={comment.id} back={back} />
        </details>
      )}
    </li>
  )
}

function CommentForm({ entryId, parentId, back }: { entryId: number; parentId?: number; back: string }) {
  return (
    <form action={addComment} className="comment-form">
      <input type="hidden" name="entry" value={entryId} />
      {parentId && <input type="hidden" name="parent" value={parentId} />}
      <input type="hidden" name="back" value={back} />
      <textarea name="body" rows={1} required placeholder="Add a comment" aria-label="Comment" />
      <button type="submit" className="button secondary">
        {parentId ? 'Reply' : 'Comment'}
      </button>
    </form>
  )
}

/** One news item or memory. In the timeline, the date sits in the left column. */
export function EntryCard({ entry, back }: { entry: EntryView; back: string }) {
  const kind = entry.type === 'memory' ? 'memory' : 'news'
  return (
    <article className="entry" id={`entry-${entry.id}`}>
      {entry.pending && <span className="entry-pending">Waiting for an admin to approve. Only you can see this.</span>}
      {entry.title && <h3>{entry.title}</h3>}
      <p className="entry-byline">
        {entry.source ? (
          <>
            <Link href={`/p/${entry.source.slug}`}>{entry.source.name}</Link>’s {kind}, shared by {entry.sharedBy}
          </>
        ) : (
          <>Shared by {entry.sharedBy}</>
        )}
      </p>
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

/** Memories in the order they happened, each dated in the margin. */
export function Timeline({ entries, back }: { entries: EntryView[]; back: string }) {
  return (
    <ol className="timeline">
      {entries.map((e) => (
        <li key={e.id}>
          <div className="timeline-when">
            {e.type === 'memory' ? (formatFuzzyDate(e.occurredOn) ?? 'Undated') : formatDay(e.createdAt)}
          </div>
          <EntryCard entry={e} back={back} />
        </li>
      ))}
    </ol>
  )
}

export function Discussion({ personId, messages }: { personId: string; messages: MessageView[] }) {
  return (
    <section id="discussion">
      {messages.length === 0 && <p className="empty">No messages yet. Start the conversation.</p>}
      <ul className="comments" style={{ borderLeft: 0, paddingLeft: 0 }}>
        {messages.map((m) => (
          <li key={m.id} className={m.hidden ? 'hidden-item' : undefined}>
            <div className="comment-head">
              <Avatar name={m.author} size="tiny" />
              <strong>{m.author}</strong>
              <span className="muted">{formatDay(m.createdAt)}</span>
              {m.hidden && <span className="muted">(hidden from members)</span>}
            </div>
            <p className="comment-body pre">{m.body}</p>
          </li>
        ))}
      </ul>
      <form action={postDiscussion} className="stack" style={{ marginTop: 20 }}>
        <input type="hidden" name="person" value={personId} />
        <label>
          Write to the family about them
          <textarea name="body" rows={3} required placeholder="Say something about them" />
        </label>
        <div>
          <button type="submit" className="button">
            Post
          </button>
        </div>
      </form>
    </section>
  )
}
