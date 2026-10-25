import '../forms.css'

import { Paperclip } from 'lucide-react'
import Link from 'next/link'
import React from 'react'

import { loadPeopleIndex } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { submitEntry } from '../actions'
import { Notice } from '../components'
import { PeoplePicker } from '../PeoplePicker'
import { Shell } from '../shell/Shell'

export const metadata = { title: 'Share a memory' }

/** Add a memory or news, for yourself or on behalf of someone (e.g. Paati via WhatsApp). */
export default async function AddPage({ searchParams }: PageProps<'/add'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/add', query))
  const [index, graph] = await Promise.all([loadPeopleIndex(viewer.payload), viewerGraph(viewer)])
  const people = [...index.values()]
  const labels = shortLabels(viewer, graph, index.keys())
  const preselected = typeof query.person === 'string' ? query.person : undefined
  const about = preselected ? index.get(preselected) : undefined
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
    <Shell viewer={viewer} path={currentPath('/add', query)} active="add">
      {about && (
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link href="/people">Everyone</Link> / <Link href={`/p/${about.slug}`}>{about.displayName}</Link> / Add
        </nav>
      )}
      <h1 className="page-title">Add a memory or news</h1>
      <p className="lede form-intro">
        {about ? `About ${about.displayName}: a` : 'A'} story, a photo or a voice note. An admin looks at it before the
        family sees it.
      </p>
      <Notice error={query.error} />

      <div className="form-layout">
        <form action={submitEntry} className="form" encType="multipart/form-data">
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="person" value={preselected ?? ''} />

          <fieldset className="form-section">
            <legend>What is it?</legend>
            <div className="choices">
              <label className="choice">
                <input type="radio" name="type" value="memory" defaultChecked />
                <span>
                  <strong>A memory from the past</strong>
                  <span className="hint">Something that happened. The date can be rough.</span>
                </span>
              </label>
              <label className="choice">
                <input type="radio" name="type" value="news" />
                <span>
                  <strong>News about now</strong>
                  <span className="hint">A new job, a wedding, a first day at school.</span>
                </span>
              </label>
            </div>
          </fieldset>

          <section className="form-section">
            <h2>People</h2>
            <PeoplePicker
              name="subjects"
              legend="Who is it about?"
              hint="Choose everyone it’s about. It will appear on each of their pages."
              people={people.map((p) => ({ id: p.id, name: p.displayName, nicknames: p.nicknames, label: labels.get(p.id) }))}
              defaultSelected={about ? [about.id] : []}
              required
            />
            <label>
              Whose memory is it?
              <span className="hint">Filing something Paati told you on WhatsApp? Choose her here.</span>
              <select name="sourcePerson" defaultValue="">
                <option value="">Mine</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} — I’m sharing it for them
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="form-section">
            <h2>The story</h2>
            <label>
              <span>
                Title <span className="optional">(optional)</span>
              </span>
              <input name="title" maxLength={200} />
            </label>
            <label>
              What happened?
              <textarea name="body" rows={7} defaultValue={sharedText} />
            </label>
            <div className="field-grid">
              <label>
                <span>
                  When did it happen? <span className="optional">(optional)</span>
                </span>
                <input name="occurredOn" placeholder="1968, 1968-04, 1960s or c. 1968" />
              </label>
              <label className="inline" style={{ alignSelf: 'end', paddingBottom: 10 }}>
                <input type="checkbox" name="circa" /> Roughly, we’re not sure of the date
              </label>
            </div>
          </section>

          <section className="form-section">
            <h2>Photos and recordings</h2>
            {shared.length > 0 && (
              <div>
                <p className="hint" style={{ margin: '0 0 8px' }}>
                  Shared with this post
                </p>
                <ul className="shared-files">
                  {shared.map((m) => (
                    <li key={m.id}>
                      <input type="hidden" name="sharedMedia" value={m.id} />
                      <Paperclip size={14} aria-hidden="true" />
                      {m.filename}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <label>
              {shared.length ? 'Add more files' : 'Photos, voice notes, videos or documents'}
              <span className="hint">WhatsApp voice notes (.opus) work too.</span>
              <input type="file" name="files" multiple accept="image/*,audio/*,video/*,application/pdf,.opus" />
            </label>
          </section>

          <div className="form-actions">
            <button type="submit" className="button">
              Send for review
            </button>
            <Link href={about ? `/p/${about.slug}` : '/'}>Cancel</Link>
          </div>
        </form>

        <aside className="form-aside" aria-label="Tips">
          <h2>Sharing for someone else</h2>
          <p>
            Grandparents don’t need an account. When they send you a story or a voice note, add it here and choose
            them under “Whose memory is it?”. It will say it’s their memory, shared by you.
          </p>
          <h2>Not sure of the date?</h2>
          <p>Write the decade, like 1960s, or tick “Roughly”. A rough date still puts it in the right place.</p>
          <h2>Old documents</h2>
          <p>Photos of letters and certificates are welcome. Once their text has been read, the family can search it.</p>
        </aside>
      </div>
    </Shell>
  )
}
