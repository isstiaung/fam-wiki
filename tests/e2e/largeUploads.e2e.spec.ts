import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import { DIRECT_UPLOAD_MAX, FORM_FILES_LIMIT, PART_SIZE } from '../../src/lib/uploadRules.js'
import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Uses the dev server's local R2 (Miniflare).

const voiceNote = readFileSync(fileURLToPath(new URL('../fixtures/voice-note.opus', import.meta.url)))
const STORY = 'The whole wedding video from Madurai'
const NAME = 'wedding-video'

/** Only what this test creates. */
async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'entries', where: { body: { equals: STORY } } })
  await payload.delete({ collection: 'media', where: { filename: { like: NAME } } })
}

const json = (data: object) => ({ headers: { Origin: BASE, 'Content-Type': 'application/json' }, data })

test.describe('Big files upload straight to R2', () => {
  test.beforeAll(cleanUp)
  test.afterAll(cleanUp)

  test('a video too big for the form uploads in parts and is filed with the post', async ({ browser, request }, testInfo) => {
    // Full parts and a short last one; too big to go with the form.
    const size = 2 * PART_SIZE + 6 * 1024 * 1024 + 17
    expect(size).toBeGreaterThan(FORM_FILES_LIMIT)
    const video = randomBytes(size)
    const path = testInfo.outputPath(`${NAME}.mp4`)
    writeFileSync(path, video)

    const priya = await signedIn(browser, MEMBER)
    await priya.goto(`${BASE}/add`)
    await priya.getByRole('checkbox', { name: 'Venkatesan (Thatha)' }).check()
    await priya.getByLabel('What happened?').fill(STORY)

    const input = priya.locator('input[name=files]')
    await input.setInputFiles(path)
    const row = priya.locator('.direct-uploads li', { hasText: `${NAME}.mp4` })
    await expect(row).toContainText('Uploaded', { timeout: 60_000 })
    // It left the form: the server action never sees the bytes.
    expect(await input.evaluate((el: HTMLInputElement) => el.files?.length)).toBe(0)
    const mediaId = await row.locator('input[name=sharedMedia]').inputValue()

    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya).toHaveURL(/\?submitted=entry/)
    const entry = priya.locator('.entry', { hasText: STORY })
    await expect(entry.locator('video')).toHaveCount(1)

    // Payload serves it like any other upload, byte for byte.
    const src = await entry.locator('video').getAttribute('src')
    expect(src).toMatch(new RegExp(`/api/media/file/${NAME}\\.mp4$`))
    // Payload only honours the session cookie on same-origin requests.
    const served = await priya.request.get(src!, { headers: { Origin: BASE } })
    expect(served.status()).toBe(200)
    expect(served.headers()['content-type']).toBe('video/mp4')
    const body = await served.body()
    expect(createHash('sha256').update(body).digest('hex')).toBe(createHash('sha256').update(video).digest('hex'))

    // Filed as Priya's, under Media's usual access rules.
    const payload = await getPayload({ config })
    const media = await payload.findByID({ collection: 'media', id: mediaId, depth: 0 })
    expect(media).toMatchObject({ filesize: size, mimeType: 'video/mp4', kind: 'video' })
    expect(media._objectKey).toBeTruthy()
    expect(media.uploadedBy).toBeTruthy()
    expect((await request.get(src!, { headers: { Origin: BASE } })).ok()).toBe(false)
  })

  test('files that fit still go with the form, past the old 1 MB limit', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    await priya.goto(`${BASE}/add`)
    await priya.getByRole('checkbox', { name: 'Venkatesan (Thatha)' }).check()
    await priya.getByLabel('What happened?').fill(STORY)
    const input = priya.locator('input[name=files]')
    // A long voice note: Payload checks the content, so start from a real one.
    const buffer = Buffer.concat([voiceNote, Buffer.alloc(3 * 1024 * 1024)])
    await input.setInputFiles({ name: `${NAME}-voice.opus`, mimeType: 'audio/ogg', buffer })
    await expect(priya.locator('.direct-uploads')).toHaveCount(0)
    expect(await input.evaluate((el: HTMLInputElement) => el.files?.length)).toBe(1)

    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya).toHaveURL(/\?submitted=entry/)
    await expect(priya.locator('.entry', { hasText: STORY }).locator('audio')).toHaveCount(1)
    await cleanUp()
  })

  test('the upload routes check who is asking and what they send', async ({ browser, request }) => {
    const file = { name: `${NAME}-check.mp4`, type: 'video/mp4', size: PART_SIZE + 5 }

    expect((await request.post(`${BASE}/uploads/start`, json(file))).status()).toBe(401)

    const priya = await signedIn(browser, MEMBER)
    const start = (data: object) => priya.request.post(`${BASE}/uploads/start`, json(data))
    expect((await start({ ...file, name: 'page.html', type: 'text/html' })).status()).toBe(415)
    expect((await start({ ...file, size: DIRECT_UPLOAD_MAX + 1 })).status()).toBe(413)
    expect((await start({ ...file, size: 0 })).status()).toBe(400)

    const started = await start(file)
    expect(started.status()).toBe(200)
    const { token, partSize, parts } = await started.json()
    expect({ partSize, parts }).toEqual({ partSize: PART_SIZE, parts: 2 })

    // Parts must be exactly the planned size.
    const part = (n: number, bytes: number, as = priya.request) =>
      as.post(`${BASE}/uploads/part?n=${n}`, {
        headers: { Origin: BASE, 'X-Upload-Token': token, 'Content-Type': 'application/octet-stream' },
        data: Buffer.alloc(bytes),
      })
    expect((await part(1, 1024)).status()).toBe(400)
    expect((await part(3, 5)).status()).toBe(400)

    // Someone else can't add to Priya's upload, or forge a token.
    const arjun = await signedIn(browser, ADMIN)
    expect((await part(2, 5, arjun.request)).status()).toBe(403)
    // Only these routes make media without a file; Payload's own API still needs one.
    const noFile = await arjun.request.post(`${BASE}/api/media`, json({ alt: 'no file', filename: 'x.mp4' }))
    expect(noFile.status()).toBe(400)
    const forged = await priya.request.post(`${BASE}/uploads/part?n=2`, {
      headers: { Origin: BASE, 'X-Upload-Token': `${token.split('.')[0]}.forged`, 'Content-Type': 'application/octet-stream' },
      data: Buffer.alloc(5),
    })
    expect(forged.status()).toBe(400)

    // Finishing needs every part; a cancelled upload can't be finished.
    const second = await part(2, 5)
    expect(second.status()).toBe(200)
    const onlySecond = [await second.json()]
    expect((await priya.request.post(`${BASE}/uploads/complete`, json({ token, parts: onlySecond }))).status()).toBe(400)
    expect((await priya.request.post(`${BASE}/uploads/abort`, json({ token }))).status()).toBe(204)

    const payload = await getPayload({ config })
    const left = await payload.count({ collection: 'media', where: { filename: { equals: file.name } } })
    expect(left.totalDocs).toBe(0)
  })
})
