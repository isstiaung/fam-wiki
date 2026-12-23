import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import { storeThumbnail } from '../../src/lib/photos.js'
import { isThumbnailName } from '../../src/lib/uploadRules.js'
import config, { mediaBucket } from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Uses the dev server's local R2 (Miniflare).
//
// A photo's thumbnail sits next to uploads in R2 and in the files URL space,
// under `<photo>-thumb-<8 hex>.jpg`. No upload, by any route, may end up with
// a thumbnail's name: it would replace the thumbnail's bytes, and deleting
// the upload (the nightly cleanup does, for unfiled ones) would delete it.

const NAME = 'e2e-thumbguard'
const jpeg = readFileSync(fileURLToPath(new URL('../fixtures/photo.jpg', import.meta.url)))
/** Starts like a JPEG, which is all storeThumbnail checks. */
const THUMB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('the real thumbnail')])

async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'media', where: { filename: { like: NAME } }, overrideAccess: true })
}

/** A photo with a thumbnail, as the bulk uploader leaves it. Returns the thumbnail's name. */
async function photoWithThumbnail(name = `${NAME}.jpg`) {
  const payload = await getPayload({ config })
  const photo = await payload.create({
    collection: 'media',
    data: {},
    file: { data: jpeg, mimetype: 'image/jpeg', name, size: jpeg.length },
    overrideAccess: true,
  })
  expect(await storeThumbnail(payload, mediaBucket, photo, THUMB, { width: 4, height: 3 })).toBe(true)
  const stored = await payload.findByID({ collection: 'media', id: photo.id, depth: 0 })
  const thumbnail = stored.sizes!.thumbnail!.filename!
  expect(isThumbnailName(thumbnail)).toBe(true)
  return { id: photo.id, filename: stored.filename!, thumbnail }
}

/** The thumbnail's bytes in R2, or null when it is gone. */
async function inBucket(key: string) {
  const object = await mediaBucket.get(key)
  return object ? new Uint8Array(await object.arrayBuffer()) : null
}

const share = (page: Page, name: string) =>
  page.request.post(`${BASE}/share`, {
    headers: { Origin: BASE },
    multipart: { files: { name, mimeType: 'image/jpeg', buffer: jpeg } },
    maxRedirects: 0,
  })

test.describe('A thumbnail’s name can’t be taken by an upload', () => {
  test.beforeEach(cleanUp)
  test.afterAll(cleanUp)

  test('a shared file named like a thumbnail, with a character Payload strips, is stored under another name', async ({ browser }) => {
    const payload = await getPayload({ config })
    const { thumbnail } = await photoWithThumbnail()
    const priya = await signedIn(browser, MEMBER)

    // Each of these is cleaned to exactly the thumbnail's name when Payload stores it.
    const disguised = [
      thumbnail.replace('-thumb-', '-th?umb-'),
      thumbnail.replace('-thumb-', '-thumb*-'),
      `${thumbnail}?x`,
      `${thumbnail}#x`,
      thumbnail.replace('.jpg', ' .jpg'),
      thumbnail.replace('.jpg', '..jpg'),
      `C:\\photos\\${thumbnail}`,
      thumbnail,
    ]
    for (const name of disguised) {
      const shared = await share(priya, name)
      expect(shared.status(), name).toBe(303)
      const id = Number(new URL(shared.headers().location, BASE).searchParams.get('media'))
      expect(id, name).toBeGreaterThan(0)
      const upload = await payload.findByID({ collection: 'media', id, depth: 0 })
      expect(upload.filename, name).not.toBe(thumbnail)
      expect(isThumbnailName(upload.filename!), `${name} → ${upload.filename}`).toBe(false)
      // The thumbnail is still the thumbnail…
      expect(await inBucket(thumbnail), name).toEqual(THUMB)
      // …and removing the upload, as the nightly cleanup would, leaves it alone.
      await payload.delete({ collection: 'media', id, overrideAccess: true })
      expect(await inBucket(thumbnail), name).toEqual(THUMB)
    }
  })

  test('a direct upload never gets a thumbnail’s name either', async ({ browser }) => {
    const { thumbnail } = await photoWithThumbnail()
    const priya = await signedIn(browser, MEMBER)
    for (const name of [thumbnail.replace('-thumb-', '-th?umb-'), `${thumbnail}?x`, thumbnail]) {
      const started = await priya.request.post(`${BASE}/uploads/start`, {
        headers: { Origin: BASE },
        data: { name, type: 'image/jpeg', size: 1024 },
      })
      expect(started.status(), name).toBe(200)
      const { token } = (await started.json()) as { token: string }
      const ticket = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()) as { filename: string }
      await priya.request.post(`${BASE}/uploads/abort`, { headers: { Origin: BASE }, data: { token } })
      expect(ticket.filename, name).not.toBe(thumbnail)
      expect(isThumbnailName(ticket.filename), `${name} → ${ticket.filename}`).toBe(false)
    }
  })

  test('the admin panel’s own upload and rename can’t take one, nor point a thumbnail at another file', async ({ browser }) => {
    const payload = await getPayload({ config })
    const { id: photoId, filename, thumbnail } = await photoWithThumbnail()
    const arjun = await signedIn(browser, ADMIN)

    // POST /api/media with a file, as the admin panel's upload does.
    const created = await arjun.request.post(`${BASE}/api/media`, {
      headers: { Origin: BASE },
      multipart: { file: { name: thumbnail, mimeType: 'image/jpeg', buffer: jpeg }, _payload: JSON.stringify({ alt: NAME }) },
    })
    expect(created.status()).toBe(201)
    const { doc } = (await created.json()) as { doc: { id: number; filename: string } }
    expect(doc.filename).not.toBe(thumbnail)
    expect(isThumbnailName(doc.filename)).toBe(false)
    expect(await inBucket(thumbnail)).toEqual(THUMB)

    // PATCH /api/media/<id>: Payload drops a filename or sizes sent over REST, so neither changes…
    const names = async (id: number) => {
      const item = await payload.findByID({ collection: 'media', id, depth: 0 })
      return { filename: item.filename, thumbnail: item.sizes?.thumbnail?.filename ?? null }
    }
    const wanted = [
      { filename: thumbnail },
      { filename: `${NAME}-thumb-0123abcd.jpg` },
      // A "thumbnail" that is really someone else's file: deleting this item would delete that file.
      { sizes: { thumbnail: { filename, mimeType: 'image/jpeg' } } },
      { sizes: { thumbnail: { filename: thumbnail, mimeType: 'image/jpeg' } } },
      { sizes: { thumbnail: { filename: `${NAME}-not-a-thumbnail.jpg`, mimeType: 'image/jpeg' } } },
    ]
    for (const data of wanted) {
      const patched = await arjun.request.patch(`${BASE}/api/media/${doc.id}`, { headers: { Origin: BASE }, data })
      expect([200, 400], JSON.stringify(data)).toContain(patched.status())
      expect(await names(doc.id), JSON.stringify(data)).toEqual({ filename: doc.filename, thumbnail: null })
    }
    // …and server code, which can set them (a direct upload, a restore, storeThumbnail), is held to the rules by Media itself.
    for (const data of wanted) {
      await expect(payload.update({ collection: 'media', id: doc.id, data, overrideAccess: true }), JSON.stringify(data)).rejects.toThrow()
      expect(await names(doc.id), JSON.stringify(data)).toEqual({ filename: doc.filename, thumbnail: null })
    }
    // A record for bytes already in R2 (what a direct upload or a restore files) can't claim the name either.
    for (const name of [thumbnail, `${NAME}-thumb-0123abcd.jpg`, filename]) {
      await expect(
        payload.create({
          collection: 'media',
          data: { filename: name, mimeType: 'image/jpeg', filesize: jpeg.length, _objectKey: crypto.randomUUID() },
          context: { directUpload: true },
          overrideAccess: true,
        }),
        name,
      ).rejects.toThrow()
    }
    await payload.delete({ collection: 'media', id: doc.id, overrideAccess: true })
    expect(await inBucket(thumbnail)).toEqual(THUMB)
    expect(await inBucket(filename)).not.toBeNull()

    // The photo keeps its own thumbnail through an ordinary edit.
    const edited = await arjun.request.patch(`${BASE}/api/media/${photoId}`, { headers: { Origin: BASE }, data: { alt: 'Still here' } })
    expect(edited.status()).toBe(200)
    expect((await payload.findByID({ collection: 'media', id: photoId, depth: 0 })).sizes?.thumbnail?.filename).toBe(thumbnail)
  })
})
