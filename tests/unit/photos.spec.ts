import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import type { PersonSummary } from '@/lib/family/load'
import {
  THUMB_MAX_BYTES,
  canDeletePhoto,
  canSeePhoto,
  dateInputValue,
  isJpeg,
  photoChangeSet,
  readPhotoTags,
  savePhoto,
  setProfilePhoto,
  storeThumbnail,
  thumbnailName,
  toPhotoView,
  visiblePhotos,
  type PhotoTags,
} from '@/lib/photos'
import type { Entry, Media, User } from '@/payload-types'

const admin = { user: { id: 1 } as User, role: 'admin' as const }
const priya = { user: { id: 2 } as User, role: 'member' as const }
const ravi = { user: { id: 3 } as User, role: 'member' as const }

const photo = (status: 'draft' | 'published', submittedBy = 2) =>
  ({ id: 10, type: 'photo', _status: status, submittedBy }) as Entry

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])

describe('who can see and remove a photo', () => {
  it('shows published photos to every member', () => {
    expect(canSeePhoto(ravi, photo('published'))).toBe(true)
  })

  it('keeps a draft to its uploader and admins', () => {
    expect(canSeePhoto(priya, photo('draft'))).toBe(true)
    expect(canSeePhoto(admin, photo('draft'))).toBe(true)
    expect(canSeePhoto(ravi, photo('draft'))).toBe(false)
  })

  it('only treats photo entries as photos', () => {
    expect(canSeePhoto(ravi, { ...photo('published'), type: 'memory' })).toBe(false)
    expect(canSeePhoto(ravi, null)).toBe(false)
  })

  it('lets members remove only their own photos that never went live', () => {
    expect(canDeletePhoto(priya, photo('draft'), false)).toBe(true)
    expect(canDeletePhoto(priya, photo('draft'), true)).toBe(false)
    expect(canDeletePhoto(priya, photo('published'), true)).toBe(false)
    expect(canDeletePhoto(ravi, photo('draft'), false)).toBe(false)
    expect(canDeletePhoto(admin, photo('published'), true)).toBe(true)
  })

  it('queries published photos plus the viewer’s own drafts', () => {
    expect(visiblePhotos(ravi)).toEqual({
      and: [
        { type: { equals: 'photo' } },
        {
          or: [
            { _status: { equals: 'published' } },
            { and: [{ _status: { equals: 'draft' } }, { submittedBy: { equals: 3 } }] },
          ],
        },
      ],
    })
  })
})

describe('reading tags', () => {
  it('trims text, keeps numeric ids once and parses the fuzzy date', () => {
    expect(
      readPhotoTags({ people: ['4', '4', 'x', 5], caption: '  Wedding  ', date: '1970s', circa: false, place: ' Madurai ' }),
    ).toEqual({ people: ['4', '5'], caption: 'Wedding', occurredOn: { value: '1970', precision: 'decade', circa: false }, place: 'Madurai' })
  })

  it('takes "circa" from the checkbox or the text', () => {
    expect(readPhotoTags({ date: '1972', circa: true })).toMatchObject({ occurredOn: { value: '1972', circa: true } })
    expect(readPhotoTags({ date: 'c. 1972-05' })).toMatchObject({ occurredOn: { precision: 'month', circa: true } })
  })

  it('rejects a date it can’t read and allows none', () => {
    expect(readPhotoTags({ date: 'last summer' })).toBe('invalidDate')
    expect(readPhotoTags({})).toEqual({ people: [], caption: '', occurredOn: null, place: '' })
  })

  it('writes dates back the way people type them', () => {
    expect(dateInputValue({ value: '1970', precision: 'decade' })).toBe('1970s')
    expect(dateInputValue({ value: '1972-05', precision: 'month' })).toBe('1972-05')
    expect(dateInputValue(null)).toBe('')
  })
})

describe('batches and thumbnails', () => {
  it('ties a batch to the account that uploaded it', () => {
    expect(photoChangeSet(2, 'b1e2c3d4-aaaa')).toBe('photos-2-b1e2c3d4-aaaa')
    expect(photoChangeSet(2, 'short')).toBeUndefined()
    expect(photoChangeSet(2, 'photos-3-../x')).toBeUndefined()
    expect(photoChangeSet(2, null)).toBeUndefined()
  })

  it('names thumbnails after the photo with a random part', () => {
    expect(thumbnailName('IMG_1234.jpeg', 'abcd1234')).toBe('IMG_1234-thumb-abcd1234.jpg')
    expect(thumbnailName('scan', 'abcd1234')).toBe('scan-thumb-abcd1234.jpg')
    expect(thumbnailName('a.jpg')).not.toBe(thumbnailName('a.jpg'))
  })

  it('recognises a JPEG by its first bytes', () => {
    expect(isJpeg(JPEG)).toBe(true)
    expect(isJpeg(new TextEncoder().encode('<html>'))).toBe(false)
  })

  const media = { id: 7, filename: 'wedding.jpg' } as Pick<Media, 'id' | 'filename' | '_objectKey' | 'sizes'>
  const fakes = () => {
    const bucket = { put: vi.fn(async () => null) }
    const payload = { update: vi.fn(async () => ({})) } as unknown as Payload
    return { bucket, payload }
  }

  it('stores a thumbnail next to the photo and records it as its thumbnail size', async () => {
    const { bucket, payload } = fakes()
    expect(await storeThumbnail(payload, bucket as never, { ...media, _objectKey: 'abc' }, JPEG, { width: 480, height: 320 })).toBe(true)
    const [key, , options] = bucket.put.mock.calls[0] as unknown as [string, Blob, { httpMetadata: unknown }]
    expect(key).toMatch(/^abc\/wedding-thumb-[0-9a-f]{8}\.jpg$/)
    expect(options.httpMetadata).toEqual({ contentType: 'image/jpeg' })
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({
      collection: 'media',
      id: 7,
      data: { sizes: { thumbnail: { filename: key.slice(4), mimeType: 'image/jpeg', width: 480, height: 320 } } },
    })
  })

  it('refuses anything that isn’t a small JPEG, and photos that already have one', async () => {
    const { bucket, payload } = fakes()
    expect(await storeThumbnail(payload, bucket as never, media, new TextEncoder().encode('<svg/>'), {})).toBe(false)
    const big = new Uint8Array(THUMB_MAX_BYTES + 1)
    big.set(JPEG)
    expect(await storeThumbnail(payload, bucket as never, media, big, {})).toBe(false)
    const already = { ...media, sizes: { thumbnail: { filename: 'x.jpg' } } }
    expect(await storeThumbnail(payload, bucket as never, already, JPEG, {})).toBe(false)
    expect(bucket.put).not.toHaveBeenCalled()
  })
})

describe('saving', () => {
  const tags: PhotoTags = { people: ['4'], caption: 'Wedding', occurredOn: null, place: 'Madurai' }
  const fakePayload = (everPublished: boolean, pendingDraft = false) =>
    ({
      update: vi.fn(async () => ({ id: 10 })),
      create: vi.fn(async () => ({ id: 10 })),
      countVersions: vi.fn(async ({ where }: { where: { and: Record<string, unknown>[] } }) => ({
        totalDocs: where.and.some((w) => 'latest' in w) ? Number(pendingDraft) : Number(everPublished),
      })),
      // The latest version: someone else's draft when one is waiting.
      findVersions: vi.fn(async () => ({
        docs: pendingDraft ? [{ parent: 10, version: { _status: 'draft', submittedBy: { id: 99, name: 'Ravi' } } }] : [],
      })),
    }) as unknown as Payload

  it('publishes an admin’s tags straight away', async () => {
    const payload = fakePayload(false)
    await savePhoto(payload, admin, { ...photo('draft'), changeSet: 'photos-2-batch' } as Entry, tags)
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({
      collection: 'entries',
      id: 10,
      data: { subjects: [4], body: 'Wedding', place: 'Madurai', _status: 'published' },
    })
    expect(vi.mocked(payload.update).mock.calls[0][0]).not.toHaveProperty('draft')
  })

  it('holds an admin’s tags as a draft when someone else’s change to the photo is waiting', async () => {
    const payload = fakePayload(true, true)
    await savePhoto(payload, admin, photo('published') as Entry, tags)
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({ draft: true, data: { _status: 'draft' } })
  })

  it('an admin’s save publishes a member’s photo that has never been live, and leaves its author alone', async () => {
    // What the review queue's "Look at the photo" leads to: the admin fixes a tag and saves.
    const payload = fakePayload(false, true)
    await savePhoto(payload, admin, { ...photo('draft', 99), changeSet: 'photos-99-batch' } as Entry, tags)
    const [call] = vi.mocked(payload.update).mock.calls[0]
    expect(call).toMatchObject({ collection: 'entries', id: 10, data: { subjects: [4], body: 'Wedding', _status: 'published' } })
    expect(call).not.toHaveProperty('draft')
    // The save doesn't send an author: Payload keeps the uploader's (see submittedByField).
    expect(call.data).not.toHaveProperty('submittedBy')
  })

  it('still publishes an admin’s tags on a photo in their own upload batch', async () => {
    const payload = fakePayload(false)
    vi.mocked(payload.findVersions).mockResolvedValue({ docs: [{ version: { _status: 'draft', submittedBy: admin.user, changeSet: 'photos-1-batch' } }] } as never)
    await savePhoto(payload, admin, { ...photo('draft'), changeSet: 'photos-1-batch' } as Entry, tags)
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({ data: { _status: 'published' } })
  })

  it('saves a member’s tags as a draft in its upload batch', async () => {
    const payload = fakePayload(false)
    await savePhoto(payload, priya, { ...photo('draft'), changeSet: 'photos-2-batch' } as Entry, tags)
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({
      draft: true,
      data: { subjects: [4], _status: 'draft', changeSet: 'photos-2-batch' },
    })
  })

  it('makes a member’s edit to a live photo a change of its own', async () => {
    const payload = fakePayload(true)
    await savePhoto(payload, ravi, { ...photo('published'), changeSet: 'photos-2-batch' } as Entry, tags)
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({ draft: true, data: { _status: 'draft', changeSet: null } })
  })

  it('sets an admin’s profile photo choice live, unless the person has an edit waiting', async () => {
    const live = fakePayload(true)
    expect(await setProfilePhoto(live, admin, '4', 7)).toBe('published')
    expect(vi.mocked(live.update).mock.calls[0][0]).toMatchObject({ collection: 'people', data: { photo: 7, _status: 'published' } })

    const waiting = fakePayload(true, true)
    expect(await setProfilePhoto(waiting, admin, '4', 7)).toBe('pending')
    expect(vi.mocked(waiting.update).mock.calls[0][0]).toMatchObject({ draft: true, data: { photo: 7, _status: 'draft' } })
  })

  it('always proposes a member’s profile photo choice', async () => {
    const payload = fakePayload(true)
    expect(await setProfilePhoto(payload, priya, '4', 7)).toBe('pending')
    expect(vi.mocked(payload.update).mock.calls[0][0]).toMatchObject({ draft: true })
  })
})

describe('showing a photo', () => {
  const people = new Map<string, PersonSummary>([
    ['4', { id: '4', slug: 'lakshmi-ab12', displayName: 'Lakshmi', nicknames: [], birth: null, death: null, isLiving: true }],
  ])
  const entry = {
    ...photo('published'),
    body: 'Wedding',
    place: 'Madurai',
    occurredOn: { value: '1972', precision: 'year', circa: true },
    subjects: [4, 99],
    media: [
      {
        id: 7,
        url: '/api/media/file/w.jpg',
        width: 2560,
        height: 1700,
        description: 'A couple in front of a temple',
        sizes: { thumbnail: { url: '/api/media/file/w-thumb-1.jpg' } },
      },
    ],
  } as unknown as Entry

  it('uses the thumbnail in grids and leaves out people no longer in the tree', () => {
    expect(toPhotoView(entry, people)).toEqual({
      id: 10,
      mediaId: 7,
      url: '/api/media/file/w.jpg',
      thumbUrl: '/api/media/file/w-thumb-1.jpg',
      width: 2560,
      height: 1700,
      caption: 'Wedding',
      date: { value: '1972', precision: 'year', circa: true },
      place: 'Madurai',
      people: [{ id: '4', name: 'Lakshmi', slug: 'lakshmi-ab12' }],
      pending: false,
      suggestion: 'A couple in front of a temple',
    })
  })

  it('falls back to the photo itself without a thumbnail, and skips a missing file', () => {
    const plain = { ...entry, media: [{ id: 7, url: '/api/media/file/w.jpg' }] } as unknown as Entry
    expect(toPhotoView(plain, people)?.thumbUrl).toBe('/api/media/file/w.jpg')
    expect(toPhotoView({ ...entry, media: [7] } as unknown as Entry, people)).toBeNull()
  })
})
