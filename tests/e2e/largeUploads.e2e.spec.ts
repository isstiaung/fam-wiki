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

  test('a file can’t be stored, or served, as a page of the wiki', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    const start = (data: object) => priya.request.post(`${BASE}/uploads/start`, json(data))
    // As a Content-Type, "image/png,text/html" is text/html to a browser.
    for (const type of ['image/png,text/html', 'image/png, text/html', 'video/mp4,image/svg+xml', 'image/svg+xml']) {
      expect((await start({ name: `${NAME}-page.png`, type, size: 64 })).status(), type).toBe(415)
    }

    // The whole route: a one-part direct upload of HTML, declared as a photo with parameters.
    const html = Buffer.from('<!doctype html><script>document.title = "ran"</script><p>hello</p>')
    const started = await start({ name: `${NAME}-page.png`, type: 'image/png; a=b,text/html', size: html.length })
    expect(started.status()).toBe(200)
    const { token } = await started.json()
    const part = await priya.request.post(`${BASE}/uploads/part?n=1`, {
      headers: { Origin: BASE, 'X-Upload-Token': token, 'Content-Type': 'application/octet-stream' },
      data: html,
    })
    expect(part.status()).toBe(200)
    const done = await priya.request.post(`${BASE}/uploads/complete`, json({ token, parts: [await part.json()] }))
    expect(done.status()).toBe(200)
    const { filename } = await done.json()
    const served = await priya.request.get(`${BASE}/api/media/file/${filename}`, { headers: { Origin: BASE } })
    expect(served.status()).toBe(200)
    expect(served.headers()['content-type']).toBe('image/png')
    expect(served.headers()['x-content-type-options']).toBe('nosniff')
    expect(served.headers()['content-security-policy']).toContain("default-src 'none'")
    // Opened in a tab, it's a broken picture, not a page: the script never runs.
    await priya.goto(`${BASE}/api/media/file/${filename}`)
    expect(await priya.title()).not.toBe('ran')
    expect(await priya.evaluate(() => document.contentType)).toBe('image/png')
  })

  test('voice notes and PDFs still open in a tab of their own', async ({ browser }) => {
    const payload = await getPayload({ config })
    // Small but whole: Payload checks a PDF has its header, xref table and end marker.
    const pdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
        '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
        '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj',
        'xref',
        '0 4',
        '0000000000 65535 f ',
        '0000000009 00000 n ',
        '0000000052 00000 n ',
        '0000000101 00000 n ',
        'trailer<</Size 4/Root 1 0 R>>',
        'startxref',
        '164',
        '%%EOF',
      ].join('\n'),
    )
    const make = (name: string, mimetype: string, data: Buffer) =>
      payload.create({ collection: 'media', data: {}, file: { data, mimetype, name, size: data.length }, overrideAccess: true })
    const [note, scan] = [await make(`${NAME}-note.opus`, 'audio/ogg', voiceNote), await make(`${NAME}-scan.pdf`, 'application/pdf', pdf)]

    const arjun = await signedIn(browser, ADMIN)
    const head = async (filename: string) => (await arjun.request.get(`${BASE}/api/media/file/${filename}`, { headers: { Origin: BASE } })).headers()
    const noteHeaders = await head(note.filename!)
    expect(noteHeaders['x-content-type-options']).toBe('nosniff')
    expect(noteHeaders['content-security-policy']).toContain("media-src 'self'")
    expect(noteHeaders['content-security-policy']).not.toContain('sandbox')
    const scanHeaders = await head(scan.filename!)
    expect(scanHeaders['content-type']).toBe('application/pdf')
    expect(scanHeaders['x-content-type-options']).toBe('nosniff')
    expect(scanHeaders['content-security-policy']).toContain("script-src 'none'")
    expect(scanHeaders['content-disposition']).toBeUndefined()

    // The voice note plays in the browser's own player (as from Tell the wiki's "source" link).
    await arjun.goto(`${BASE}/api/media/file/${note.filename}`)
    await expect.poll(() => arjun.evaluate(() => document.querySelector('video')?.readyState ?? -1), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
    // The PDF opens in the browser's viewer rather than being blocked or downloaded.
    const download = arjun.waitForEvent('download', { timeout: 3_000 }).then(
      () => true,
      () => false,
    )
    await arjun.goto(`${BASE}/api/media/file/${scan.filename}`).catch(() => {})
    expect(await download).toBe(false)
    expect(await arjun.evaluate(() => document.contentType)).toBe('application/pdf')
  })
})
