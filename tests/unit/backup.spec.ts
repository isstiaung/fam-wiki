import type { Payload } from 'payload'
import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { recordBatches, type BackupArchive } from '@/lib/backup/archive'
import { objectKeyOf, REFS, thumbnailFilename, type BackupSlug, type Doc } from '@/lib/backup/format'
import {
  mapped,
  remapRecord,
  remapTellSubmission,
  repliesAfterParents,
  setMapped,
  versionsInOrder,
  type IdMap,
} from '@/lib/backup/remap'
import { newRestoreState, restoreRecords, restoreThumbnail, restoreUsers, type RestoreState } from '@/lib/backup/restore'
import { runRestore, StepFailed, UndoFailed, type RestoreTransport } from '@/lib/backup/run'
import { chunks, MAX_IN } from '@/lib/chunks'
import { t } from './translator'

describe('remapRecord', () => {
  const ids: IdMap = { people: { '1': 101, '2': 102 }, users: { '7': 507 }, media: { '3': 303 } }

  it('points relationships at the new ids and drops what Payload manages', () => {
    const entry = { id: 9, createdAt: 'x', updatedAt: 'y', _status: 'published', body: 'Hi', subjects: [1, { id: 2 }], media: [3], sourcePerson: 1, submittedBy: 7 }
    expect(remapRecord('entries', entry, ids)).toEqual({
      data: { body: 'Hi', subjects: [101, 102], media: [303], sourcePerson: 101, submittedBy: 507 },
      dropped: [],
    })
  })

  it('drops links to things not in the backup, and says when a record can’t exist without one', () => {
    const link = { id: 5, parent: 1, child: 99, kind: 'biological', submittedBy: 8 }
    expect(remapRecord('parent-links', link, ids)).toEqual({
      data: { parent: 101, child: null, kind: 'biological', submittedBy: null },
      dropped: [
        { field: 'child', id: '99' },
        { field: 'submittedBy', id: '8' },
      ],
      unusable: 'child',
    })
    // An entry keeps the subjects that exist.
    const kept = remapRecord('entries', { id: 1, subjects: [1, 99] }, ids)
    expect(kept.data.subjects).toEqual([101])
    expect(kept.unusable).toBeUndefined()
    expect(remapRecord('entries', { id: 1, subjects: [99] }, ids).unusable).toBe('subjects')
  })

  it('keeps a photo nobody is tagged in yet, with its place', () => {
    const photo = remapRecord('entries', { id: 1, type: 'photo', subjects: [], media: [3], place: 'Madurai' }, ids)
    expect(photo.unusable).toBeUndefined()
    expect(photo.data).toMatchObject({ type: 'photo', subjects: [], media: [303], place: 'Madurai' })
  })

  it('maps a Tell the wiki submission’s source, people and author', () => {
    const submission = { id: 4, title: 'Notes', source: 3, about: [1, 99], toldBy: 2, createdBy: 8, changeSet: 'tell-abc' }
    const result = remapRecord('tell-submissions', submission, ids, { fallbackUser: 1 })
    expect(result.data).toEqual({ title: 'Notes', source: 303, about: [101], toldBy: 102, createdBy: 1, changeSet: 'tell-abc' })
    expect(result.unusable).toBeUndefined()
  })

  it('credits the restoring admin when an author’s account isn’t restored', () => {
    const comment = { id: 1, entry: 4, author: 8, body: 'Lovely' }
    const result = remapRecord('comments', comment, { ...ids, entries: { '4': 404 } }, { fallbackUser: 1 })
    expect(result.data).toEqual({ entry: 404, author: 1, body: 'Lovely' })
    expect(result.unusable).toBeUndefined()
  })

  it('skips a photo whose file wasn’t restored', () => {
    const photo = remapRecord('entries', { id: 1, type: 'photo', subjects: [1], media: [99], place: 'Madurai' }, ids)
    expect(photo.unusable).toBe('media')
    // A post keeps its words without the file.
    expect(remapRecord('entries', { id: 2, type: 'news', subjects: [1], media: [99], body: 'Hi' }, ids).unusable).toBeUndefined()
  })

  it('points ids inside an article’s rich text at the new records', () => {
    const text = (value: string) => ({ type: 'text', text: value })
    const body = {
      root: {
        type: 'root',
        children: [
          { type: 'paragraph', children: [text('See '), { type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'people', value: 2 } }, children: [text('Kavya')] }] },
          { type: 'upload', relationTo: 'media', value: 3, fields: null as unknown },
          { type: 'relationship', relationTo: 'people', value: { id: 1 } },
          { type: 'upload', relationTo: 'media', value: 98 },
          { type: 'paragraph', children: [{ type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'people', value: 97 } }, children: [text('Gone')] }] },
          { type: 'paragraph', children: [{ type: 'link', fields: { linkType: 'custom', url: '/p/kavya' }, children: [text('By slug')] }] },
        ],
      },
    }
    const result = remapRecord('articles', { id: 41, person: 1, body }, ids)
    expect((result.data.body as typeof body).root.children).toEqual([
      { type: 'paragraph', children: [text('See '), { type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'people', value: 102 } }, children: [text('Kavya')] }] },
      { type: 'upload', relationTo: 'media', value: 303, fields: null },
      { type: 'relationship', relationTo: 'people', value: 101 },
      // An image that wasn't restored goes; a link to someone who wasn't keeps its words.
      { type: 'paragraph', children: [text('Gone')] },
      { type: 'paragraph', children: [{ type: 'link', fields: { linkType: 'custom', url: '/p/kavya' }, children: [text('By slug')] }] },
    ])
    expect(result.dropped).toEqual([
      { field: 'body', id: '98' },
      { field: 'body', id: '97' },
    ])
    expect(body.root.children[1]).toMatchObject({ value: 3 }) // the backup's copy is left alone
  })

  it('follows a photo batch to its uploader’s new account', () => {
    expect(remapRecord('entries', { id: 1, type: 'photo', changeSet: 'photos-7-abcdef12', submittedBy: 7 }, ids).data.changeSet).toBe('photos-507-abcdef12')
    // Not restored: the restoring admin, like submittedBy.
    expect(remapRecord('entries', { id: 1, changeSet: 'photos-8-abcdef12' }, ids, { fallbackUser: 1 }).data.changeSet).toBe('photos-1-abcdef12')
    expect(remapRecord('people', { id: 1, changeSet: 'tell-abc' }, ids).data.changeSet).toBe('tell-abc')
    // The origin that remembers the batch follows the account too, even once the change set has moved on.
    expect(remapRecord('entries', { id: 1, changeSet: null, origin: 'photos-7-abcdef12' }, ids).data).toMatchObject({ changeSet: null, origin: 'photos-507-abcdef12' })
  })

  it('knows every relationship field of every collection it restores', () => {
    expect(Object.keys(REFS).sort()).toEqual(
      [
        'articles',
        'comments',
        'discussion-messages',
        'entries',
        'import-sources',
        'media',
        'parent-links',
        'partnerships',
        'people',
        'tell-submissions',
        'users',
      ].sort(),
    )
  })
})

describe('remapTellSubmission', () => {
  const ids: IdMap = { people: { '1': 101, '2': 102 }, articles: { '41': 441 } }

  it('points Undo at the restored records and drops changes to records that weren’t restored', () => {
    const data: Record<string, unknown> = {
      changeSet: 'tell-abc',
      applied: {
        changeSet: 'tell-abc',
        counts: { people: 1, updated: 2 },
        updated: [
          { collection: 'people', id: 1, before: { occupation: null }, after: { occupation: 'Teacher' } },
          { collection: 'articles', id: 41, before: { body: null }, after: { body: 'x' } },
          { collection: 'people', id: 99, before: { rasi: null }, after: { rasi: 'Mesham' } },
        ],
      },
    }
    expect(remapTellSubmission(data, ids)).toEqual([{ field: 'applied', id: '99' }])
    expect(data.applied).toEqual({
      changeSet: 'tell-abc',
      counts: { people: 1, updated: 2 },
      updated: [
        { collection: 'people', id: 101, before: { occupation: null }, after: { occupation: 'Teacher' } },
        { collection: 'articles', id: 441, before: { body: null }, after: { body: 'x' } },
      ],
    })
  })

  it('re-matches proposed people to the restored family, or leaves them unmatched', () => {
    const data: Record<string, unknown> = {
      proposal: {
        summary: 's',
        people: [
          { ref: 'p1', existingId: 2, matchConfidence: 'high' },
          { ref: 'p2', existingId: null, matchConfidence: null },
          { ref: 'p3', existingId: 99, matchConfidence: 'low' },
        ],
      },
    }
    expect(remapTellSubmission(data, ids)).toEqual([{ field: 'proposal', id: '99' }])
    expect((data.proposal as { people: unknown[] }).people).toEqual([
      { ref: 'p1', existingId: 102, matchConfidence: 'high' },
      { ref: 'p2', existingId: null, matchConfidence: null },
      { ref: 'p3', existingId: null, matchConfidence: null },
    ])
  })

  it('leaves submissions that changed nothing alone', () => {
    const data: Record<string, unknown> = { applied: null, proposal: null }
    expect(remapTellSubmission(data, ids)).toEqual([])
    expect(data).toEqual({ applied: null, proposal: null })
  })
})

describe('thumbnails', () => {
  const doc = { id: 3, filename: 'p.jpg', sizes: { thumbnail: { filename: 'p-thumb-1a2b3c4d.jpg', mimeType: 'image/jpeg', width: 480, height: 360 } } }

  it('reads the thumbnail’s name only when it’s safe as part of a key', () => {
    expect(thumbnailFilename(doc)).toBe('p-thumb-1a2b3c4d.jpg')
    expect(thumbnailFilename({ sizes: { thumbnail: { filename: '../x.jpg' } } })).toBeUndefined()
    expect(thumbnailFilename({ sizes: { thumbnail: { filename: null } } })).toBeUndefined()
    expect(thumbnailFilename({})).toBeUndefined()
  })

  it('puts a thumbnail back next to its photo with its size details', async () => {
    const puts: { key: string; type?: string }[] = []
    const bucket = {
      put: async (key: string, _value: unknown, options?: R2PutOptions): Promise<null> => {
        puts.push({ key, type: (options?.httpMetadata as { contentType?: string } | undefined)?.contentType })
        return null
      },
    } as unknown as Pick<R2Bucket, 'put'>
    const sizes = await restoreThumbnail(bucket, { _objectKey: 'new-uuid' }, doc, new Uint8Array([0xff, 0xd8, 0xff, 1, 2]))
    expect(puts).toEqual([{ key: 'new-uuid/p-thumb-1a2b3c4d.jpg', type: 'image/jpeg' }])
    expect(sizes).toEqual({ thumbnail: { filename: 'p-thumb-1a2b3c4d.jpg', mimeType: 'image/jpeg', filesize: 5, width: 480, height: 360 } })
    // No bytes, or no thumbnail in the backup: nothing to do.
    expect(await restoreThumbnail(bucket, { _objectKey: 'x' }, doc, undefined)).toBeUndefined()
    expect(await restoreThumbnail(bucket, { _objectKey: 'x' }, { id: 4 }, new Uint8Array([1]))).toBeUndefined()
    expect(puts).toHaveLength(1)
  })

  it('only restores JPEG thumbnails, served as JPEG whatever the backup says', async () => {
    const puts: string[] = []
    const bucket = {
      put: async (_key: string, _value: unknown, options?: R2PutOptions): Promise<null> => {
        puts.push((options?.httpMetadata as { contentType: string }).contentType)
        return null
      },
    } as unknown as Pick<R2Bucket, 'put'>
    const html = { ...doc, sizes: { thumbnail: { ...doc.sizes.thumbnail, mimeType: 'text/html' } } }
    expect(await restoreThumbnail(bucket, { _objectKey: 'x' }, html, new TextEncoder().encode('<script>'))).toBeUndefined()
    const sizes = await restoreThumbnail(bucket, { _objectKey: 'x' }, html, new Uint8Array([0xff, 0xd8, 0xff, 1]))
    expect(sizes?.thumbnail.mimeType).toBe('image/jpeg')
    expect(puts).toEqual(['image/jpeg'])
  })
})

describe('restore order helpers', () => {
  it('puts replies after the comments they answer', () => {
    const comments = [
      { id: 5, parent: 9 },
      { id: 9, parent: null },
      { id: 2, parent: { id: 5 } },
    ]
    expect(repliesAfterParents(comments).map((c) => c.id)).toEqual([9, 5, 2])
  })

  it('replays versions oldest first', () => {
    const v = (id: number, updatedAt: string) => ({ id, updatedAt })
    expect(versionsInOrder([v(3, '2026-02'), v(1, '2026-01'), v(2, '2026-01')]).map((x) => x.id)).toEqual([1, 2, 3])
  })

  it('keeps id lists under D1’s 100 bound parameters, even bound twice', () => {
    expect(MAX_IN * 2).toBeLessThan(100)
    const slices = chunks(Array.from({ length: 200 }, (_, i) => i))
    expect(slices.map((s) => s.length)).toEqual([40, 40, 40, 40, 40])
  })

  it('spreads a long history over several steps, oldest first', () => {
    const versions = Array.from({ length: 100 }, (_, i) => ({ id: 1000 - i, parent: 5, version: {}, createdAt: '', updatedAt: `2026-01-01T00:00:${String(99 - i).padStart(3, '0')}` }))
    const history = {
      records: { people: [{ id: 4 }, { id: 5 }, { id: 6 }] },
      versions: { people: [...versions, { id: 1, parent: 4, version: {}, createdAt: '', updatedAt: '2026' }] },
    } as unknown as BackupArchive
    const batches = recordBatches(history, 'people')
    const weight = (batch: ReturnType<typeof recordBatches>[number]) => batch.reduce((w, i) => w + (i.continued ? 0 : 1) + (i.versions?.length ?? 0), 0)
    expect(batches.every((b) => weight(b) <= 40)).toBe(true)
    const five = batches.flat().filter((i) => i.doc.id === 5)
    expect(five.map((i) => Boolean(i.continued))).toEqual([false, true, true])
    expect(five.flatMap((i) => i.versions!.map((v) => v.id))).toEqual(versions.map((v) => v.id).reverse())
    expect(batches.flat().map((i) => i.doc.id)).toEqual([4, 5, 5, 5, 6])
  })

  it('finds a media file where the R2 plugin stores it', () => {
    expect(objectKeyOf({ filename: 'a.png' })).toBe('a.png')
    expect(objectKeyOf({ filename: 'a.mp4', _objectKey: 'uuid', prefix: null })).toBe('uuid/a.mp4')
  })
})

/** A site in memory: new ids start at 1000, so any id that wasn't remapped stands out. */
function memorySite({ failOn, partial }: { failOn?: BackupSlug; partial?: boolean } = {}) {
  const tables: Partial<Record<BackupSlug, Map<number, Record<string, unknown>>>> = {}
  let next = 1000
  const insert = (slug: BackupSlug, data: Record<string, unknown>) => {
    const id = next++
    ;(tables[slug] ??= new Map()).set(id, data)
    return id
  }
  const restoreItems = (slug: BackupSlug, docs: Doc[], state: RestoreState) => {
    for (const doc of docs) {
      if (slug === failOn) throw new Error('boom')
      const { data, unusable } = remapRecord(slug, doc, state.ids, { fallbackUser: state.fallbackUser, omit: slug === 'users' ? ['person'] : [] })
      if (slug === 'tell-submissions') remapTellSubmission(data, state.ids)
      if (!unusable) setMapped(state.ids, slug, doc.id, insert(slug, data))
    }
    return state
  }
  const transport: RestoreTransport = {
    start: async () => ({ restoreId: 'r', ids: {}, createdUsers: [], fallbackUser: insert('users', { email: 'admin' }), warnings: [] }),
    users: async (users, state) => ({ state: restoreItems('users', users, state), created: [] }),
    media: async (doc, _file, _archive, state) => restoreItems('media', [doc], state),
    records: async (slug, items, state) => {
      if (partial && slug === failOn) {
        // Like the admin page, where the state crosses the network: the step
        // creates its first record, then fails, handing back what it did.
        const sent = structuredClone(state)
        const { data } = remapRecord(slug, items[0].doc, sent.ids, { fallbackUser: sent.fallbackUser })
        setMapped(sent.ids, slug, items[0].doc.id, insert(slug, data))
        throw new StepFailed('boom', sent)
      }
      return restoreItems(slug, items.map((i) => i.doc), state)
    },
    finish: async (users, _kinship, state) => {
      for (const u of users) {
        const id = mapped(state.ids, 'users', u.id)
        if (id !== undefined) tables.users!.get(id)!.person = mapped(state.ids, 'people', u.person)
      }
      return state
    },
    undo: async (state) => {
      // Two records per call, like the real one's budget, so it's called repeatedly.
      let left = 2
      for (const slug of Object.keys(state.ids) as BackupSlug[]) {
        for (const [old, id] of Object.entries(state.ids[slug]!)) {
          if (!left--) return { state, done: false }
          tables[slug]!.delete(id)
          delete state.ids[slug]![old]
        }
      }
      return { state, done: true }
    },
    complete: async (state) => {
      completed++
      return state
    },
    end: async () => {
      ended++
    },
  }
  let ended = 0
  let completed = 0
  return { tables, transport, ended: () => ended, completed: () => completed }
}

const docs = {
  users: [{ id: 1, email: 'a@x', person: 11 }],
  media: [{ id: 3, filename: 'p.png', uploadedBy: 1 }],
  people: [
    { id: 11, givenName: 'Arjun', photo: 3 },
    { id: 12, givenName: 'Kavya' },
    { id: 13, givenName: 'Shankar' },
  ],
  'parent-links': [{ id: 21, parent: 13, child: 12, kind: 'biological' }],
  partnerships: [{ id: 31, personA: 11, personB: 12 }],
  articles: [{ id: 41, person: 11 }],
  entries: [{ id: 51, subjects: [11, 12], media: [3], submittedBy: 1 }],
  comments: [
    { id: 62, entry: 51, author: 2, body: 'reply', parent: 61 },
    { id: 61, entry: 51, author: 1, body: 'first' },
  ],
  'discussion-messages': [{ id: 71, person: 13, author: 1, body: 'hello' }],
  'tell-submissions': [
    {
      id: 81,
      source: 3,
      about: [12],
      createdBy: 1,
      status: 'applied',
      changeSet: 'tell-abc',
      applied: { changeSet: 'tell-abc', updated: [{ collection: 'articles', id: 41, before: {}, after: {} }] },
    },
  ],
} as unknown as Record<BackupSlug, Doc[]>

const archive = {
  manifest: { media: [{ id: 3, path: 'media/3/p.png', filename: 'p.png', mimeType: 'image/png', size: 1 }] },
  records: { ...docs, comments: repliesAfterParents(docs.comments) },
  versions: { people: [], 'parent-links': [], partnerships: [], articles: [], entries: [] },
  kinship: null,
  file: (path: string) => (path === 'media/3/p.png' ? {} : undefined),
} as unknown as BackupArchive

describe('runRestore', () => {
  it('recreates every record with its relationships pointing at the new ids', async () => {
    const { tables, transport, ended, completed } = memorySite()
    const summary = await runRestore(archive, transport, t)
    expect([completed(), ended()]).toEqual([1, 1])
    expect(summary.counts).toMatchObject({ users: 1, media: 1, people: 3, 'parent-links': 1, comments: 2 })

    const name = (id: unknown) => tables.people!.get(id as number)?.givenName
    const [link] = tables['parent-links']!.values()
    expect([name(link.parent), name(link.child)]).toEqual(['Shankar', 'Kavya'])
    const [entry] = tables.entries!.values()
    expect((entry.subjects as number[]).map(name)).toEqual(['Arjun', 'Kavya'])
    expect(tables.media!.has((entry.media as number[])[0])).toBe(true)

    const comments = [...tables.comments!.entries()]
    const first = comments.find(([, c]) => c.body === 'first')!
    const reply = comments.find(([, c]) => c.body === 'reply')!
    expect(reply[1].parent).toBe(first[0])
    // Account 2 isn't in the backup: the restoring admin is credited.
    expect(reply[1].author).toBe(1000)

    const [account] = [...tables.users!.values()].filter((u) => u.email === 'a@x')
    expect(name(account.person)).toBe('Arjun')
    const [arjun] = [...tables.people!.values()].filter((p) => p.givenName === 'Arjun')
    expect(arjun.photo).toBe(mapped({ media: { '3': [...tables.media!.keys()][0] } }, 'media', 3))

    // Submissions come after the articles their Undo refers to.
    const [submission] = tables['tell-submissions']!.values()
    const [articleId] = tables.articles!.keys()
    expect(submission).toMatchObject({ source: [...tables.media!.keys()][0], changeSet: 'tell-abc' })
    expect((submission.about as number[]).map(name)).toEqual(['Kavya'])
    expect((submission.applied as { updated: { id: number }[] }).updated[0].id).toBe(articleId)
  })

  it('removes everything it added when a step fails', async () => {
    const { tables, transport, ended, completed } = memorySite({ failOn: 'comments' })
    await expect(runRestore(archive, transport, t)).rejects.toThrow('boom')
    for (const slug of ['media', 'people', 'parent-links', 'entries'] as BackupSlug[]) expect(tables[slug]?.size ?? 0).toBe(0)
    expect([completed(), ended()]).toEqual([0, 1])
  })

  it('undoes the restore if it can’t be marked finished, and only warns if its note can’t be removed', async () => {
    const failing = memorySite()
    failing.transport.complete = async () => {
      throw new Error('R2 down')
    }
    await expect(runRestore(archive, failing.transport, t)).rejects.toThrow('R2 down')
    expect(failing.tables.people?.size ?? 0).toBe(0)

    const leftover = memorySite()
    leftover.transport.end = async () => {
      throw new Error('R2 down')
    }
    const summary = await runRestore(archive, leftover.transport, t)
    expect(summary.warnings).toContain(t('backup.markerLeft'))
    expect(leftover.tables.people?.size).toBe(3)
  })

  it('also removes what a step created before it failed', async () => {
    const { tables, transport } = memorySite({ failOn: 'comments', partial: true })
    await expect(runRestore(archive, transport, t)).rejects.toThrow('boom')
    for (const slug of ['media', 'people', 'entries', 'comments'] as BackupSlug[]) expect(tables[slug]?.size ?? 0).toBe(0)
  })

  it('goes on without a file that isn’t in the backup, and says so', async () => {
    const photo = { id: 52, type: 'photo', subjects: [11], media: [4] }
    const missing = {
      ...archive,
      records: { ...archive.records, media: [...archive.records.media, { id: 4, filename: 'gone.jpg' }], entries: [...archive.records.entries, photo] },
    } as unknown as BackupArchive
    const { tables, transport } = memorySite()
    const summary = await runRestore(missing, transport, t)
    expect(summary.warnings).toContain(t('backup.fileMissing', { file: 'gone.jpg' }))
    expect(summary.counts).toMatchObject({ media: 1, people: 3, entries: 1, comments: 2 })
    expect([...tables.entries!.values()].map((e) => e.type)).not.toContain('photo')
  })

  it('says so when the undo fails too', async () => {
    const { transport } = memorySite({ failOn: 'entries' })
    transport.undo = async () => {
      throw new Error('undo broke')
    }
    await expect(runRestore(archive, transport, t)).rejects.toBeInstanceOf(UndoFailed)
  })
})

type CreateArgs = { collection: string; data: Record<string, unknown>; context?: Record<string, unknown> }

/** Just enough of Payload for one restore step: `create` runs `onCreate`. */
function fakePayload(onCreate: (args: CreateArgs) => unknown) {
  let next = 500
  return {
    find: async () => ({ docs: [] as unknown[] }),
    create: async (args: CreateArgs) => {
      onCreate(args)
      return { id: next++, ...args.data }
    },
  } as unknown as Payload
}

describe('restore steps', () => {
  it('skips a record that fails validation, naming it, and goes on', async () => {
    const created: unknown[] = []
    const payload = fakePayload(({ data }) => {
      if (!data.body) throw new ValidationError({ collection: 'entries', errors: [{ path: 'body', message: 'Add some words or a file.' }] })
      created.push(data.body)
    })
    const state: RestoreState = { ...newRestoreState(1), ids: { people: { '11': 111 } } }
    const items = [{ doc: { id: 51, type: 'news', subjects: [11] } }, { doc: { id: 52, type: 'news', subjects: [11], body: 'Kept' } }]
    await restoreRecords(payload, 'entries', items as never, state, t)
    expect(created).toEqual(['Kept'])
    expect(state.ids.entries).toEqual({ '52': 500 })
    expect(state.warnings).toHaveLength(1)
    expect(state.warnings[0]).toMatch(/^Skipped entries 51: .*invalid/)
  })

  it('fails the step on anything else', async () => {
    const payload = fakePayload(() => {
      throw new Error('D1 is down')
    })
    const state: RestoreState = { ...newRestoreState(1), ids: { people: { '11': 111 } } }
    await expect(restoreRecords(payload, 'entries', [{ doc: { id: 51, subjects: [11], body: 'x' } }] as never, state, t)).rejects.toThrow('D1 is down')
  })

  it('creates accounts with the role and status they had, but never the dev seed’s', async () => {
    const created: CreateArgs[] = []
    const payload = fakePayload((args) => created.push(args))
    const users = [
      { id: 1, email: 'admin@family.local', role: 'admin', status: 'active' },
      { id: 2, email: 'Owner@Example.com', role: 'admin', status: 'active' },
      { id: 3, email: 'cousin@example.com', role: 'member', status: 'pending' },
    ]
    const { state, created: accounts } = await restoreUsers(payload, users as never, newRestoreState(1), { createAccounts: true }, t)
    expect(accounts).toEqual([
      { email: 'owner@example.com', role: 'admin' },
      { email: 'cousin@example.com', role: 'member' },
    ])
    expect(created.map((c) => [c.data.role, c.data.status])).toEqual([
      ['admin', 'active'],
      ['member', 'pending'],
    ])
    // Without it, Users' defaultStatus refuses an account a script creates with no admin signed in.
    expect(created.every((c) => c.context?.trustedSetup === true)).toBe(true)
    expect(state.warnings).toEqual([t('backup.devAccountSkipped', { email: 'admin@family.local' })])
    expect(state.ids.users).toEqual({ '2': 500, '3': 501 })
  })
})
