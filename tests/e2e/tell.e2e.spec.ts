import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload } from 'payload'

import messages from '../../src/messages/en'
import { undoTelling } from '../../src/lib/tell/apply'
import { FIXTURE_TEXT } from '../../src/lib/tell/fixture'
import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed, and a dev server started with TELL_WIKI_FIXTURE=1 so
// "Claude" answers with the sample proposal in src/lib/tell/fixture.ts
// (Playwright's own server sets it; a server you started yourself may not).

const MARK = 'e2e-tell'

/** Undo and remove anything this test's submissions left behind. */
async function cleanUp() {
  const payload = await getPayload({ config })
  const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
  const { docs } = await payload.find({
    collection: 'tell-submissions',
    where: { text: { contains: MARK } },
    pagination: false,
    depth: 0,
  })
  for (const s of docs) {
    if (s.status === 'applied') await undoTelling(payload, s, t)
    await payload.delete({ collection: 'tell-submissions', id: s.id })
  }
}

test.describe('Tell the wiki', () => {
  test.beforeAll(cleanUp)
  test.afterAll(cleanUp)

  test('members cannot open it', async ({ browser }) => {
    const page = await signedIn(browser, MEMBER)
    const response = await page.goto(`${BASE}/tell`)
    expect(response?.status()).toBe(404)
  })

  test('an admin reviews a proposal, applies it and undoes it', async ({ browser }) => {
    const page = await signedIn(browser, ADMIN)
    await page.goto(`${BASE}/tell`)
    test.skip(
      !(await page.getByText('Development mode: answers come from a built-in sample').isVisible()),
      'Start the dev server with TELL_WIKI_FIXTURE=1 to run this test.',
    )

    await page.getByLabel('Notes or messages').fill(`${FIXTURE_TEXT}\n${MARK}`)
    await page.getByRole('button', { name: 'Read it' }).click()
    // Reading takes a while by design ("this can take a minute or two").
    await expect(page).toHaveURL(/\/tell\/\d+$/, { timeout: 60_000 })
    const submission = page.url()
    await expect(page.getByRole('heading', { name: /A WhatsApp message from Paati/ })).toBeVisible()

    // Matched to people in the tree, new people, and the source quotes.
    const mani = page.locator('.tell-item', { has: page.getByRole('checkbox', { name: 'Include: Mani', exact: true }) })
    await expect(mani.getByText('In the tree')).toBeVisible()
    await expect(mani.getByText('Sure match')).toBeVisible()
    await expect(page.locator('.tell-item', { hasText: 'Selvi' }).first().getByText('New', { exact: true })).toBeVisible()

    // Thatha's birth year clashes with the tree: flagged and left unticked.
    const thathaBirth = page.getByRole('checkbox', { name: 'Include: Venkatesan: birth date' })
    await expect(thathaBirth).not.toBeChecked()
    await expect(page.getByText('The wiki says “1928”')).toBeVisible()
    await expect(page.getByText('Not sure: The family list says 1928; Paati corrects it.')).toBeVisible()

    // Unticking a new person disables what depends on them.
    await page.getByRole('checkbox', { name: 'Include: Nila', exact: true }).uncheck()
    await expect(page.getByRole('checkbox', { name: 'Include: Mani → parent of Nila' })).toBeDisabled()
    await page.getByRole('checkbox', { name: 'Include: Nila', exact: true }).check()

    // Tick the story (unsure of its date) and fix the date.
    await page.getByRole('checkbox', { name: 'Include: Mani and the temple tank' }).check()
    await page.getByLabel('When it happened').fill('c. 1971')

    await expect(page.getByText(/Applying writes 8 records/)).toBeVisible()
    await page.getByRole('button', { name: 'Apply ticked items' }).click()
    await expect(page.getByRole('heading', { name: 'Applied' })).toBeVisible()
    await expect(page.getByText('2 people added')).toBeVisible()
    await expect(page.getByText('1 memory')).toBeVisible()

    // Live in the tree: Nila is Mani's daughter, and the memory is on his page.
    await page.goto(`${BASE}/people`)
    await page.getByRole('link', { name: /^Mani\b/ }).first().click()
    await expect(page).toHaveURL(/\/p\/mani/)
    await expect(page.locator('section', { hasText: 'Children' }).last()).toContainText('Nila')
    await expect(page.getByText('Mani and the temple tank').first()).toBeVisible()

    // Undo puts everything back.
    await page.goto(submission)
    await expect(page.getByRole('heading', { name: 'Applied' })).toBeVisible()
    await page.getByRole('button', { name: 'Undo all of it' }).click()
    await expect(page.getByText('Undone. Everything this submission added was removed')).toBeVisible()

    const payload = await getPayload({ config })
    const left = await payload.find({ collection: 'people', where: { givenName: { in: ['Selvi', 'Nila'] } }, depth: 0 })
    expect(left.totalDocs).toBe(0)
    const maniNow = await payload.find({ collection: 'people', where: { givenName: { equals: 'Mani' } }, depth: 0 })
    expect(maniNow.docs[0].birth?.value ?? null).toBeNull()
    const memories = await payload.find({ collection: 'entries', where: { title: { equals: 'Mani and the temple tank' } }, depth: 0 })
    expect(memories.totalDocs).toBe(0)
  })
})
