import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import { publishChangeSet } from '../../src/lib/moderation.js'
import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Uses the dev server's local R2 (Miniflare).

const NAME = 'bulk-e2e'
const other = { email: 'photos-e2e@family.local', password: 'photos-e2e' }

/** Only what this test creates: the photo entries take their files (and thumbnails) with them. */
async function cleanUp() {
  const payload = await getPayload({ config })
  const media = await payload.find({ collection: 'media', where: { filename: { like: NAME } }, pagination: false, depth: 0 })
  const ids = media.docs.map((m) => m.id)
  if (ids.length) {
    // People who got one of these as their profile photo (published or pending) let go of it.
    await payload.update({ collection: 'people', where: { photo: { in: ids } }, data: { photo: null }, overrideAccess: true })
    await payload.delete({ collection: 'entries', where: { media: { in: ids } }, overrideAccess: true })
    await payload.delete({ collection: 'media', where: { id: { in: ids } }, overrideAccess: true })
  }
  await payload.delete({ collection: 'users', where: { email: { equals: other.email } } })
}

/** A few small JPEGs drawn in the browser, each a different colour. */
async function makeJpegs(page: Page, count: number) {
  const encoded = await page.evaluate(async (n) => {
    const out: string[] = []
    for (let i = 0; i < n; i++) {
      const canvas = document.createElement('canvas')
      canvas.width = 1200
      canvas.height = 800
      const context = canvas.getContext('2d')!
      context.fillStyle = `hsl(${(i * 97) % 360} 60% 55%)`
      context.fillRect(0, 0, 1200, 800)
      context.fillStyle = '#fff'
      context.font = '120px sans-serif'
      context.fillText(`Photo ${i + 1}`, 300, 450)
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (let j = 0; j < bytes.length; j += 0x8000) binary += String.fromCharCode(...bytes.subarray(j, j + 0x8000))
      out.push(btoa(binary))
    }
    return out
  }, count)
  return encoded.map((b64, i) => ({ name: `${NAME}-${Date.now()}-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') }))
}

async function uploadPhotos(page: Page, count: number) {
  await page.goto(`${BASE}/photos/new`)
  const files = await makeJpegs(page, count)
  await page.locator('.drop-actions input[type=file][accept="image/*"]').setInputFiles(files)
  await expect(page.getByRole('status')).toContainText(`${count} photo${count > 1 ? 's' : ''} uploaded`, { timeout: 60_000 })
  return files.map((f) => f.name)
}

/** Wait until the tagging screen answers clicks and keys (the shortcuts list opens). */
async function tagScreenReady(page: Page) {
  const list = page.getByText('Same people, date and place as the last photo')
  await expect(async () => {
    if (!(await list.isVisible())) await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    await expect(list).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 30_000 })
}

const status = (page: Page, url: string) => page.evaluate((u) => fetch(u).then((r) => r.status), url)

async function photoEntries(filenames: string[]) {
  const payload = await getPayload({ config })
  const media = await payload.find({ collection: 'media', where: { filename: { in: filenames } }, pagination: false, depth: 0 })
  const entries = await payload.find({
    collection: 'entries',
    where: { media: { in: media.docs.map((m) => m.id) } },
    draft: true,
    pagination: false,
    depth: 1,
  })
  return { media: media.docs, entries: entries.docs }
}

test.describe('Bulk photos', () => {
  // First visits compile pages in dev (the admin review queue especially).
  test.describe.configure({ timeout: 120_000 })
  test.beforeAll(async () => {
    await cleanUp()
    const payload = await getPayload({ config })
    await payload.create({
      collection: 'users',
      data: { ...other, name: 'Other', role: 'member', status: 'active' },
      context: { trustedSetup: true },
    })
  })
  test.afterAll(cleanUp)

  test('an admin uploads, tags with the keyboard, and the photos show in the person’s gallery', async ({ browser }) => {
    const arjun = await signedIn(browser, ADMIN)
    const names = await uploadPhotos(arjun, 2)

    // Each photo is a draft photo entry with a browser-made thumbnail stored next to it.
    const uploaded = await photoEntries(names)
    expect(uploaded.entries).toHaveLength(2)
    for (const e of uploaded.entries) expect(e).toMatchObject({ type: 'photo', _status: 'draft' })
    for (const m of uploaded.media) {
      expect(m.sizes?.thumbnail?.filename).toMatch(/-thumb-[0-9a-f]{8}\.jpg$/)
      expect(m.width).toBe(1200)
      expect(await status(arjun, m.sizes!.thumbnail!.url!)).toBe(200)
    }

    await arjun.getByRole('link', { name: 'Tag these 2 photos' }).click()
    await expect(arjun.getByRole('heading', { name: 'Who’s in these photos?' })).toBeVisible()
    await expect(arjun.getByText('Photo 1 of 2')).toBeVisible()
    await tagScreenReady(arjun)

    // Photo 1: pick Lakshmi by typing, caption, date and place, then ⌘/Ctrl+Enter.
    await arjun.keyboard.press('p')
    await arjun.keyboard.type('Lakshmi')
    await arjun.keyboard.press('Enter')
    await arjun.keyboard.press('Escape')
    await arjun.keyboard.press('c')
    await arjun.keyboard.type('At the Meenakshi temple')
    await arjun.keyboard.press('Escape')
    await arjun.keyboard.press('d')
    await arjun.keyboard.type('1972')
    await arjun.keyboard.press('Escape')
    await arjun.keyboard.press('l')
    await arjun.keyboard.type('Madurai')
    await arjun.keyboard.press('ControlOrMeta+Enter')
    await expect(arjun.getByText('Photo 2 of 2')).toBeVisible()
    await expect(arjun.getByText('1 of 2 tagged')).toBeVisible()

    // Photo 2: same people, date and place as the last one.
    await arjun.keyboard.press('r')
    await expect(arjun.getByLabel('Where')).toHaveValue('Madurai')
    await arjun.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(arjun.getByText('2 of 2 tagged')).toBeVisible()

    // Admins' tags go live straight away.
    const tagged = await photoEntries(names)
    for (const e of tagged.entries) {
      expect(e._status).toBe('published')
      expect(e.place).toBe('Madurai')
      expect(e.occurredOn?.value).toBe('1972')
      expect((e.subjects ?? []).map((s) => (typeof s === 'object' ? s.displayName : s))).toEqual(['Lakshmi'])
    }

    // Lakshmi's Photos tab shows them; the lightbox shows the caption and who's in it.
    const payload = await getPayload({ config })
    const lakshmi = (await payload.find({ collection: 'people', where: { givenName: { equals: 'Lakshmi' } } })).docs[0]
    await arjun.goto(`${BASE}/p/${lakshmi.slug}/photos`)
    await expect(arjun.locator('.tabs a[aria-current=page]')).toContainText('Photos')
    await expect(arjun.locator('.photo-grid li')).toHaveCount(2)
    await arjun.getByRole('button', { name: 'Open photo: At the Meenakshi temple' }).click()
    const lightbox = arjun.locator('.yarl__root')
    await expect(lightbox).toContainText('At the Meenakshi temple')
    await expect(lightbox).toContainText('1972 · Madurai')
    // (The lightbox keeps the neighbouring slides rendered too.)
    await expect(lightbox.getByRole('link', { name: 'Lakshmi' }).first()).toBeVisible()

    // Set as profile photo: live straight away for an admin.
    await lightbox.getByRole('button', { name: 'Set as Lakshmi’s profile photo' }).click()
    await expect(arjun.getByText('Profile photo changed.')).toBeVisible()
    const after = await payload.findByID({ collection: 'people', id: lakshmi.id, depth: 0 })
    const captioned = tagged.entries.find((e) => e.body === 'At the Meenakshi temple')!
    expect(after.photo).toBe((captioned.media![0] as { id: number }).id)
    // Restore the seed's photo (none) for other tests.
    await payload.update({ collection: 'people', id: lakshmi.id, data: { photo: lakshmi.photo ?? null }, overrideAccess: true })

    // The site-wide Photos page and the photo's own page list them too.
    await arjun.goto(`${BASE}/photos`)
    await expect(arjun.getByRole('button', { name: 'Open photo: At the Meenakshi temple' })).toBeVisible()
    await arjun.goto(`${BASE}/photos/${captioned.id}`)
    await expect(arjun.locator('.photo-caption')).toHaveText('At the Meenakshi temple')
  })

  test('a member’s photos and tags wait for review, and stay private until published', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    const [name] = await uploadPhotos(priya, 1)
    await priya.getByRole('link', { name: 'Tag this photo' }).click()
    await tagScreenReady(priya)
    await priya.getByRole('searchbox', { name: /Who’s in it/ }).fill('Kumar')
    await priya.getByRole('searchbox', { name: /Who’s in it/ }).press('Enter')
    await priya.getByLabel('Caption').fill('Kumar’s graduation')
    await priya.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(priya.getByText('Saved for review')).toBeVisible()

    const { media, entries } = await photoEntries([name])
    const [entry] = entries
    expect(entry).toMatchObject({ type: 'photo', _status: 'draft', body: 'Kumar’s graduation' })
    expect(entry.changeSet).toMatch(/^photos-\d+-/)
    const url = media[0].url!
    const thumb = media[0].sizes!.thumbnail!.url!

    // The uploader sees their own pending photo; another member and signed-out visitors don't.
    expect(await status(priya, url)).toBe(200)
    const someoneElse = await signedIn(browser, other)
    expect(await status(someoneElse, url)).toBe(403)
    expect(await status(someoneElse, thumb)).toBe(403)
    await someoneElse.goto(`${BASE}/photos/${entry.id}`)
    await expect(someoneElse.getByText('Kumar’s graduation')).toHaveCount(0)
    await someoneElse.goto(`${BASE}/photos/tag?set=${encodeURIComponent(entry.changeSet!)}`)
    await expect(someoneElse.getByText('Kumar’s graduation')).toHaveCount(0)
    const kumarPage = await getPayload({ config }).then((p) =>
      p.find({ collection: 'people', where: { givenName: { equals: 'Kumar' } } }),
    )
    await someoneElse.goto(`${BASE}/p/${kumarPage.docs[0].slug}/photos`)
    await expect(someoneElse.locator('.photo-grid img[src*="bulk-e2e"]')).toHaveCount(0)

    // It's in the review queue, with a link to look at it on the tagging screen.
    const arjun = await signedIn(browser, ADMIN)
    await arjun.goto(`${BASE}/admin/review`)
    const row = arjun.locator('tr', { hasText: 'Kumar’s graduation' })
    await expect(row).toBeVisible()
    await row.getByRole('link', { name: 'Look at the photo' }).click()
    await expect(arjun.getByLabel('Caption')).toHaveValue('Kumar’s graduation')

    // Once published, every member can see it; signed-out visitors still can't.
    const payload = await getPayload({ config })
    await publishChangeSet(payload, entry.changeSet!)
    expect(await status(someoneElse, url)).toBe(200)
    expect(await status(someoneElse, thumb)).toBe(200)
    const anonymous = await (await browser.newContext()).newPage()
    await anonymous.goto(`${BASE}/login`)
    expect(await status(anonymous, url)).toBe(403)
    expect(await status(anonymous, thumb)).toBe(403)
    await anonymous.goto(`${BASE}/photos`)
    await expect(anonymous).toHaveURL(/\/login/)

    // A member's later edit to the live photo is a draft; the live caption stays.
    await priya.goto(`${BASE}/photos/tag?photo=${entry.id}`)
    await tagScreenReady(priya)
    await priya.getByLabel('Caption').fill('Kumar graduating, 1980')
    await priya.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(priya.getByText('Saved for review')).toBeVisible()
    const live = await payload.findByID({ collection: 'entries', id: entry.id, depth: 0 })
    expect(live.body).toBe('Kumar’s graduation')
    await someoneElse.goto(`${BASE}/photos/${entry.id}`)
    await expect(someoneElse.locator('.photo-caption')).toHaveText('Kumar’s graduation')

    // A member can't remove a photo that has gone live.
    await priya.goto(`${BASE}/photos/tag?photo=${entry.id}`)
    await expect(priya.getByRole('button', { name: 'Remove photo' })).toHaveCount(0)
  })

  test('an admin who fixes a tag on a member’s waiting photo publishes it, still as the member’s', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    const [name] = await uploadPhotos(priya, 1)
    await priya.getByRole('link', { name: 'Tag this photo' }).click()
    await tagScreenReady(priya)
    await priya.getByLabel('Caption').fill('Kumar at the beech')
    await priya.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(priya.getByText('Saved for review')).toBeVisible()
    const [waiting] = (await photoEntries([name])).entries
    const uploader = typeof waiting.submittedBy === 'object' ? waiting.submittedBy?.id : waiting.submittedBy
    expect(waiting._status).toBe('draft')

    // From the review queue's link: the admin corrects the caption and saves.
    const arjun = await signedIn(browser, ADMIN)
    await arjun.goto(`${BASE}/photos/tag?photo=${waiting.id}`)
    await tagScreenReady(arjun)
    await arjun.getByLabel('Caption').fill('Kumar at the beach')
    await arjun.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(arjun.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()

    const payload = await getPayload({ config })
    const live = await payload.findByID({ collection: 'entries', id: waiting.id, depth: 0, disableErrors: true })
    expect(live).toMatchObject({ _status: 'published', body: 'Kumar at the beach', submittedBy: uploader })
    // The family sees it, and it's still Priya's.
    const someoneElse = await signedIn(browser, other)
    await someoneElse.goto(`${BASE}/photos/${waiting.id}`)
    await expect(someoneElse.locator('.photo-caption')).toHaveText('Kumar at the beach')
    await priya.goto(`${BASE}/photos/${waiting.id}`)
    await expect(priya.locator('.photo-caption')).toHaveText('Kumar at the beach')

    // A member's edit to the now-live photo waits, and an admin's save joins it rather than publishing it.
    await priya.goto(`${BASE}/photos/tag?photo=${waiting.id}`)
    await tagScreenReady(priya)
    await priya.getByLabel('Caption').fill('Kumar at Marina beach')
    await priya.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(priya.getByText('Saved for review')).toBeVisible()
    await arjun.goto(`${BASE}/photos/tag?photo=${waiting.id}`)
    await tagScreenReady(arjun)
    await arjun.getByLabel('Where').fill('Chennai')
    await arjun.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(arjun.getByText('Saved for review')).toBeVisible()
    expect((await payload.findByID({ collection: 'entries', id: waiting.id, depth: 0 })).body).toBe('Kumar at the beach')
  })

  test('the upload route only takes photos from signed-in members, with a batch', async ({ browser, request }) => {
    const anonymous = await request.post(`${BASE}/photos/upload`, {
      headers: { Origin: BASE, 'X-Photo-Batch': 'abcdefgh-1234' },
      multipart: { file: { name: `${NAME}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff]) } },
    })
    expect(anonymous.status()).toBe(401)

    const priya = await signedIn(browser, MEMBER)
    const noBatch = await priya.request.post(`${BASE}/photos/upload`, {
      headers: { Origin: BASE },
      multipart: { file: { name: `${NAME}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff]) } },
    })
    expect(noBatch.status()).toBe(400)
    const notAPhoto = await priya.request.post(`${BASE}/photos/upload`, {
      headers: { Origin: BASE, 'X-Photo-Batch': 'abcdefgh-1234' },
      multipart: { file: { name: `${NAME}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') } },
    })
    expect(notAPhoto.status()).toBe(415)
  })
})
