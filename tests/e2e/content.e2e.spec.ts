import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN as admin, BASE, MEMBER as member, signedIn } from '../helpers/session'

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url))

let thatha: { id: number; slug: string }

/** Only what this test creates: its own posts, article and message. */
async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({
    collection: 'entries',
    where: {
      and: [
        { subjects: { in: [thatha.id] } },
        { or: [{ title: { equals: 'The Madurai trip' } }, { body: { equals: 'Please reject me' } }] },
      ],
    },
  })
  await payload.delete({
    collection: 'articles',
    where: { and: [{ person: { equals: thatha.id } }, { searchText: { like: 'Born in Madurai, the eldest of five' } }] },
  })
  await payload.delete({
    collection: 'discussion-messages',
    where: { and: [{ person: { equals: thatha.id } }, { body: { equals: 'Happy birthday Thatha!' } }] },
  })
}

async function publishFromQueue(page: Page, title: string) {
  await page.goto(`${BASE}/admin/review`)
  await page.locator('tr', { hasText: title }).getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Done: published')).toBeVisible()
}

test.describe.serial('Adding, reviewing and discussing', () => {
  let priya: Page
  let arjun: Page
  const thathaPage = () => `${BASE}/p/${thatha.slug}`

  test.beforeAll(async ({ browser }) => {
    const payload = await getPayload({ config })
    const found = await payload.find({
      collection: 'people',
      where: { givenName: { equals: 'Venkatesan' } },
      limit: 1,
    })
    thatha = { id: found.docs[0].id, slug: found.docs[0].slug! }
    await cleanUp()
    priya = await signedIn(browser, member)
    arjun = await signedIn(browser, admin)
  })

  test.afterAll(cleanUp)

  test('a member files a memory for Paati with a photo and a voice note', async () => {
    await priya.goto(thathaPage())
    await priya.getByRole('link', { name: 'Add a memory or news' }).click()
    await expect(priya).toHaveURL(new RegExp(`/add\\?person=${thatha.id}`))

    // Started from Thatha's page, so he's already chosen.
    await expect(priya.getByRole('list', { name: 'Chosen: Who is it about?' })).toHaveText('Venkatesan')
    await expect(priya.getByRole('checkbox', { name: 'Venkatesan (Thatha)' })).toBeChecked()
    await priya.getByRole('radio', { name: /Someone else’s/ }).check()
    await priya.getByRole('radio', { name: 'Kamakshi (Paati)' }).check()
    await priya.getByLabel('Title (optional)').fill('The Madurai trip')
    await priya.getByLabel('What happened?').fill('Thatha took everyone to Madurai by train.')
    await priya.getByLabel('When did it happen? (optional)').fill('c. 1975')
    await priya.locator('input[name=files]').setInputFiles([
      path.join(fixtures, 'photo.png'),
      path.join(fixtures, 'voice-note.opus'),
    ])
    await priya.getByRole('button', { name: 'Send for review' }).click()

    await expect(priya).toHaveURL(`${thathaPage()}?submitted=entry`)
    const entry = priya.locator('.entry', { hasText: 'The Madurai trip' })
    await expect(entry).toContainText('Waiting for an admin to approve')
    // The date sits in the timeline margin, beside the entry.
    await expect(priya.locator('.timeline > li', { hasText: 'The Madurai trip' })).toContainText('c. 1975')
    await expect(entry).toContainText('Kamakshi’s memory, shared by Priya')
    await expect(entry.locator('img')).toHaveCount(1)
    await expect(entry.locator('audio')).toHaveCount(1)
  })

  test('nobody else sees it until an admin publishes it', async () => {
    await arjun.goto(thathaPage())
    await expect(arjun.getByText('The Madurai trip')).toHaveCount(0)

    await publishFromQueue(arjun, 'The Madurai trip')

    await priya.goto(thathaPage())
    const entry = priya.locator('.entry', { hasText: 'The Madurai trip' })
    await expect(entry).not.toContainText('Waiting for an admin')
    await arjun.goto(thathaPage())
    await expect(arjun.locator('.entry', { hasText: 'The Madurai trip' })).toBeVisible()
  })

  test('family can comment and reply straight away', async () => {
    const entry = priya.locator('.entry', { hasText: 'The Madurai trip' })
    await entry.getByPlaceholder('Add a comment').fill('I remember the train!')
    await entry.getByRole('button', { name: 'Comment' }).click()
    await expect(entry).toContainText('I remember the train!')

    const arjunsEntry = arjun.locator('.entry', { hasText: 'The Madurai trip' })
    await arjun.reload()
    const reply = arjunsEntry.locator('details', { hasText: 'Reply' })
    await reply.locator('summary').click()
    await reply.getByPlaceholder('Add a comment').fill('Paati packed idlis for everyone.')
    await reply.getByRole('button', { name: 'Reply' }).click()
    await expect(arjunsEntry.locator('.comments .comments')).toContainText('Paati packed idlis')

    // Each person sees who wrote what, including other people's comments.
    await priya.reload()
    const replyAsPriyaSees = priya.locator('.entry', { hasText: 'The Madurai trip' }).locator('.comments .comments li')
    await expect(replyAsPriyaSees).toContainText('Arjun')
  })

  test('article edits wait for review, then render as rich text', async () => {
    await priya.goto(`${thathaPage()}/edit`)
    // The block editor: "# " makes a heading, Ctrl/⌘+B toggles bold.
    const editor = priya.locator('.editor-frame [contenteditable="true"]')
    await editor.click()
    await priya.keyboard.type('# Early life')
    await priya.keyboard.press('Enter')
    await priya.keyboard.type('Born in ')
    await priya.keyboard.press('ControlOrMeta+b')
    await priya.keyboard.type('Madurai')
    await priya.keyboard.press('ControlOrMeta+b')
    await priya.keyboard.type(', the eldest of five.')
    await expect(priya.locator('input[name=markdown]')).toHaveValue(/# Early life[\s\S]*\*\*Madurai\*\*/)
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya.getByText('Your edit will go live once an admin approves it')).toBeVisible()
    await expect(priya.getByText('Nobody has written about Venkatesan yet.')).toBeVisible()

    await publishFromQueue(arjun, 'About Venkatesan')

    await priya.goto(thathaPage())
    await expect(priya.locator('.article h1')).toHaveText('Early life')
    await expect(priya.locator('.article strong')).toHaveText('Madurai')
  })

  test('a rejected post disappears', async () => {
    await priya.goto(`${BASE}/add?person=${thatha.id}`)
    await priya.getByLabel('News about now').check()
    await priya.getByLabel('What happened?').fill('Please reject me')
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya).toHaveURL(`${thathaPage()}?submitted=entry`)
    await priya.goto(`${BASE}/me`)
    await expect(priya.getByText('Please reject me')).toBeVisible()

    await arjun.goto(`${BASE}/admin/review`)
    await arjun.locator('tr', { hasText: 'Please reject me' }).getByRole('button', { name: 'Reject' }).click()
    await expect(arjun.getByText('Done: rejected')).toBeVisible()

    await priya.reload()
    await expect(priya.getByText('Please reject me')).toHaveCount(0)
    await priya.goto(thathaPage())
    await expect(priya.getByText('Please reject me')).toHaveCount(0)
  })

  test('discussion posts instantly; a hidden message vanishes for members', async () => {
    await priya.goto(`${thathaPage()}/talk`)
    await priya.getByPlaceholder('Say something about them').fill('Happy birthday Thatha!')
    await priya.getByRole('button', { name: 'Post' }).click()
    await expect(priya.locator('#discussion')).toContainText('Happy birthday Thatha!')
    await arjun.goto(`${thathaPage()}/talk`)
    await expect(arjun.locator('#discussion li', { hasText: 'Happy birthday' })).toContainText('Priya')

    const payload = await getPayload({ config })
    const message = await payload.find({
      collection: 'discussion-messages',
      where: { body: { equals: 'Happy birthday Thatha!' } },
      limit: 1,
    })
    const res = await arjun.request.patch(`${BASE}/api/discussion-messages/${message.docs[0].id}`, {
      data: { hidden: true },
      // Payload ignores the session cookie without a trusted Origin (CSRF protection),
      // which browsers send and Playwright's API client doesn't.
      headers: { Origin: BASE },
    })
    expect(res.ok(), `${res.status()} ${await res.text()}`).toBe(true)

    await priya.reload()
    await expect(priya.locator('#discussion')).not.toContainText('Happy birthday Thatha!')
    await arjun.goto(`${thathaPage()}/talk`)
    await expect(arjun.locator('#discussion')).toContainText('hidden from members')
  })

  test('media loads for family and is private to everyone else', async ({ request }) => {
    await priya.goto(thathaPage())
    const entry = priya.locator('.entry', { hasText: 'The Madurai trip' })
    // Rendered in the browser, so the photo really loaded (not just an <img> tag).
    await expect.poll(() => entry.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8)
    const audioSrc = await entry.locator('audio').getAttribute('src')
    expect(await priya.evaluate((src) => fetch(src).then((r) => r.status), audioSrc!)).toBe(200)

    // No cookie: refused.
    expect((await request.get(new URL(audioSrc!, BASE).toString())).status()).toBe(403)
  })
})
