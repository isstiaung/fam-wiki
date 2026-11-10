import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { BASE, MEMBER, signedIn } from '../helpers/session'

// Regression tests for the adversarial pass: each was a real hole.
const other = { email: 'other-e2e@family.local', password: 'other-e2e' }
const photo = readFileSync(fileURLToPath(new URL('../fixtures/photo.png', import.meta.url)))
const api = { headers: { Origin: BASE } } // what a browser on our site would send

async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'users', where: { email: { equals: other.email } } })
  await payload.delete({ collection: 'media', where: { filename: { like: 'private-e2e' } } })
}

test.describe('Access rules', () => {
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

  test('members can’t read hidden relationships, drafts or history through the API', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    for (const path of [
      '/api/partnerships?where[endReason][equals]=divorce',
      '/api/parent-links?where[kind][equals]=adoptive',
      '/api/people',
      '/api/entries?where[_status][equals]=draft',
      '/api/articles',
      '/api/partnerships/versions',
    ]) {
      expect((await priya.request.get(`${BASE}${path}`, api)).status(), path).toBe(403)
    }
    const graphql = await priya.request.post(`${BASE}/api/graphql`, { ...api, data: { query: '{ __typename }' } })
    expect(graphql.status()).toBe(404)
  })

  test('members can’t change the email they sign in with', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    const me = (await (await priya.request.get(`${BASE}/api/users/me`, api)).json()).user
    await priya.request.patch(`${BASE}/api/users/${me.id}`, { ...api, data: { email: 'someone-else@example.com' } })
    const after = (await (await priya.request.get(`${BASE}/api/users/me`, api)).json()).user
    expect(after.email).toBe(MEMBER.email)
  })

  test('a file stays private until it’s part of a published post', async ({ browser }) => {
    const priya = await signedIn(browser, MEMBER)
    const shared = await priya.request.post(`${BASE}/share`, {
      ...api,
      multipart: { files: { name: 'private-e2e.png', mimeType: 'image/png', buffer: photo } },
      maxRedirects: 0,
    })
    const id = new URL(shared.headers().location, BASE).searchParams.get('media')!
    const payload = await getPayload({ config })
    const url = (await payload.findByID({ collection: 'media', id })).url!

    const status = (page: typeof priya) => page.evaluate((u) => fetch(u).then((r) => r.status), url)
    expect(await status(priya)).toBe(200) // the uploader
    const someoneElse = await signedIn(browser, other)
    expect(await status(someoneElse)).toBe(403)
    expect((await someoneElse.request.get(`${BASE}/api/media/${id}`, api)).status()).toBe(404)
  })

  test('setting an account back to pending cuts off access straight away', async ({ browser }) => {
    const page = await signedIn(browser, other)
    const payload = await getPayload({ config })
    const user = (await payload.find({ collection: 'users', where: { email: { equals: other.email } } })).docs[0]
    await payload.update({ collection: 'users', id: user.id, data: { status: 'pending' } })

    // Their session still exists, but it no longer opens anything.
    expect((await page.request.get(`${BASE}/api/media`, api)).status()).toBe(403)
    await page.goto(`${BASE}/`)
    await expect(page).toHaveURL(/\/login\?error=pending/)
  })
})
