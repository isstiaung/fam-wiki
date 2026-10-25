import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

const voiceNote = readFileSync(fileURLToPath(new URL('../fixtures/voice-note.opus', import.meta.url)))
const SHARED_TEXT = 'Paati talking about the Madurai trip'

/** Only what this test creates: the post and the shared file. */
async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'entries', where: { body: { equals: SHARED_TEXT } } })
  await payload.delete({ collection: 'media', where: { filename: { like: 'paati-voice' } } })
}

test.describe('Sharing from WhatsApp (Android share target)', () => {
  test.beforeAll(cleanUp)
  test.afterAll(cleanUp)

  test('the app is installable with a share target', async ({ request }) => {
    const manifest = await (await request.get(`${BASE}/manifest.webmanifest`)).json()
    expect(manifest.share_target).toMatchObject({ action: '/share', method: 'POST', enctype: 'multipart/form-data' })
    expect(manifest.icons).toHaveLength(2)
  })

  test('a shared voice note lands in "Add a memory" and can be filed', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    const shared = await priya.request.post(`${BASE}/share`, {
      headers: { Origin: BASE },
      multipart: {
        text: SHARED_TEXT,
        files: { name: 'paati-voice.opus', mimeType: 'audio/ogg', buffer: voiceNote },
      },
      maxRedirects: 0,
    })
    expect(shared.status()).toBe(303)
    const location = shared.headers().location
    expect(location).toMatch(/\/add\?media=\d+&text=/)

    await priya.goto(new URL(location, BASE).toString())
    await expect(priya.getByText('Shared with this post')).toBeVisible()
    await expect(priya.getByText(/paati-voice/)).toBeVisible()
    await expect(priya.getByLabel('What happened?')).toHaveValue('Paati talking about the Madurai trip')

    // Arjun can't pick up Priya's upload by reusing the link.
    const arjun = await signedIn(browser, ADMIN)
    await arjun.goto(new URL(location, BASE).toString())
    await expect(arjun.getByText('Shared with this post')).toHaveCount(0)

    await priya.getByRole('checkbox', { name: 'Venkatesan (Thatha)' }).check()
    await priya.getByRole('radio', { name: /Someone else’s/ }).check()
    await priya.getByRole('radio', { name: 'Kamakshi (Paati)' }).check()
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya).toHaveURL(/\?submitted=entry/)
    const entry = priya.locator('.entry', { hasText: 'Paati talking about the Madurai trip' })
    await expect(entry.locator('audio')).toHaveCount(1)
    await expect(entry).toContainText('Kamakshi’s memory, shared by Priya')
  })

  test('signed-out shares go to sign in', async ({ request }) => {
    const res = await request.post(`${BASE}/share`, {
      multipart: { text: 'hello' },
      maxRedirects: 0,
    })
    expect(res.status()).toBe(303)
    expect(res.headers().location).toContain('/login?redirect=%2Fadd')
  })
})
