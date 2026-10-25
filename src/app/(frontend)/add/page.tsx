import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { currentPath, requireViewer } from '@/lib/viewer'
import { submitEntry } from '../actions'
import { Notice, TopBar } from '../components'

/** Add a memory or news, for yourself or on behalf of someone (e.g. Paati via WhatsApp). */
export default async function AddPage({ searchParams }: PageProps<'/add'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/add', query))
  const people = [...(await loadPeopleIndex(viewer.payload)).values()]
  const preselected = typeof query.person === 'string' ? query.person : undefined
  // Where to come back to on a validation error, keeping shared files and text.
  const back = currentPath('/add', { person: preselected, media: query.media, text: query.text })

  // Files shared from another app (see share/route.ts); only the viewer's own.
  const sharedIds = (typeof query.media === 'string' ? query.media : '').split(',').filter((v) => /^\d+$/.test(v))
  const shared = sharedIds.length
    ? (
        await viewer.payload.find({
          collection: 'media',
          where: { and: [{ id: { in: sharedIds } }, { uploadedBy: { equals: viewer.user.id } }] },
          pagination: false,
          depth: 0,
        })
      ).docs
    : []
  const sharedText = typeof query.text === 'string' ? query.text : ''

  return (
    <>
      <TopBar language={viewer.language} path={currentPath('/add', query)} />
      <h1>Add a memory or news</h1>
      <Notice error={query.error} />
      <p className="muted">An admin will check it before everyone can see it.</p>

      <form action={submitEntry} className="stack" encType="multipart/form-data">
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="person" value={preselected ?? ''} />
        <fieldset>
          <legend>What is it?</legend>
          <label className="inline">
            <input type="radio" name="type" value="memory" defaultChecked /> A memory from the past
          </label>
          <label className="inline">
            <input type="radio" name="type" value="news" /> News about now
          </label>
        </fieldset>

        <label>
          Who is it about? (hold Ctrl/⌘ to pick several)
          <select name="subjects" multiple required size={6} defaultValue={preselected ? [preselected] : []}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
                {p.nicknames.length ? ` (${p.nicknames.join(', ')})` : ''}
              </option>
            ))}
          </select>
        </label>

        <label>
          Whose memory is it?
          <select name="sourcePerson" defaultValue="">
            <option value="">Mine</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName} — I’m sharing it for them
              </option>
            ))}
          </select>
        </label>

        <label>
          Title (optional)
          <input name="title" maxLength={200} />
        </label>

        <label>
          What happened?
          <textarea name="body" rows={6} defaultValue={sharedText} />
        </label>

        <label>
          When did it happen? (memories)
          <input name="occurredOn" placeholder="1968, 1968-04, 1960s or c. 1968" />
        </label>
        <label className="inline">
          <input type="checkbox" name="circa" /> Roughly — we’re not sure of the date
        </label>

        {shared.length > 0 && (
          <fieldset>
            <legend>Shared with this post</legend>
            <ul>
              {shared.map((m) => (
                <li key={m.id}>
                  <input type="hidden" name="sharedMedia" value={m.id} />
                  {m.filename}
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        <label>
          {shared.length ? 'Add more files' : 'Photos, voice notes, videos or documents'}
          <input type="file" name="files" multiple accept="image/*,audio/*,video/*,application/pdf,.opus" />
        </label>

        <button type="submit">Send for review</button>
      </form>
    </>
  )
}
