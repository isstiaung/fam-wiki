import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Regression tests for the adversarial pass: each was a real hole.
const other = { email: 'other-e2e@family.local', password: 'other-e2e' }
const FREE = 'E2e-access-free'
const photo = readFileSync(fileURLToPath(new URL('../fixtures/photo.png', import.meta.url)))
const api = { headers: { Origin: BASE } } // what a browser on our site would send

async function cleanUp() {
  const payload = await getPayload({ config })
  const others = await payload.find({ collection: 'users', where: { email: { equals: other.email } }, depth: 0 })
  for (const user of others.docs) {
    await payload.delete({ collection: 'payload-locked-documents', where: { 'user.value': { equals: user.id } } })
  }
  await payload.delete({ collection: 'users', where: { email: { equals: other.email } } })
  await payload.delete({ collection: 'people', where: { givenName: { equals: FREE } } })
  await payload.delete({ collection: 'media', where: { filename: { like: 'private-e2e' } } })
  await payload.delete({ collection: 'payload-preferences', where: { key: { like: 'e2e-' } } })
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

  test('removing an account, or taking admin away, ends its sessions', async ({ browser }) => {
    const payload = await getPayload({ config })
    const user = (await payload.find({ collection: 'users', where: { email: { equals: other.email } } })).docs[0]
    const admin = (await payload.find({ collection: 'users', where: { email: { equals: ADMIN.email } } })).docs[0]
    const sessions = async () =>
      ((await payload.findByID({ collection: 'users', id: user.id, depth: 0, showHiddenFields: true })) as { sessions?: unknown[] }).sessions ?? []

    // Removed (set back to pending) by an admin: signed out everywhere, at once.
    const page = await signedIn(browser, other)
    expect((await sessions()).length).toBeGreaterThan(0)
    await payload.update({ collection: 'users', id: user.id, data: { status: 'pending' }, user: admin, overrideAccess: false })
    expect(await sessions()).toEqual([])
    expect((await (await page.request.get(`${BASE}/api/users/me`, api)).json()).user).toBeNull()
    expect((await page.request.post(`${BASE}/api/users/refresh-token`, api)).status()).toBe(403)
    expect((await page.request.get(`${BASE}/api/media`, api)).status()).toBe(403)
    await page.goto(`${BASE}/`)
    await expect(page).toHaveURL(/\/login\?redirect=/)
    await page.context().close()

    // An admin made a member: the sessions that said "admin" are gone; other edits leave sessions alone.
    await payload.update({ collection: 'users', id: user.id, data: { status: 'active', role: 'admin' }, user: admin, overrideAccess: false })
    const asAdmin = await signedIn(browser, other)
    await payload.update({ collection: 'users', id: user.id, data: { name: 'Other, renamed' }, user: admin, overrideAccess: false })
    expect((await sessions()).length).toBeGreaterThan(0)
    await payload.update({ collection: 'users', id: user.id, data: { role: 'member' }, user: admin, overrideAccess: false })
    expect(await sessions()).toEqual([])
    expect((await asAdmin.request.get(`${BASE}/api/people`, api)).status()).toBe(403)
    await asAdmin.context().close()
  })

  test('a member can’t rename themselves or say who they are through the API, only with “This is me”', async ({ browser }) => {
    const payload = await getPayload({ config })
    const user = (await payload.find({ collection: 'users', where: { email: { equals: other.email } } })).docs[0]
    await payload.update({ collection: 'users', id: user.id, data: { status: 'active', role: 'member', name: 'Other', requestedPerson: null } })
    const page = await signedIn(browser, other)
    // Someone who already has an account (the seed's member), someone free, and someone not published.
    const priya = (await payload.find({ collection: 'users', where: { email: { equals: MEMBER.email } }, depth: 0 })).docs[0]
    const taken = priya.person as number
    const free = await payload.create({ collection: 'people', data: { givenName: FREE, gender: 'female', _status: 'published' } })
    const unpublished = await payload.create({ collection: 'people', data: { givenName: FREE, familyName: 'Draft', gender: 'female', _status: 'draft' }, draft: true })
    const stored = () => payload.findByID({ collection: 'users', id: user.id, depth: 0 })

    // Straight to Payload's API, which lets an account update itself: nothing of who they are changes.
    for (const data of [
      { name: 'Arjun (admin)' },
      { requestedPerson: taken },
      { requestedPerson: unpublished.id },
      { requestedPerson: free.id },
      { name: 'Arjun (admin)', requestedPerson: free.id, person: free.id, role: 'admin', sub: 'made-up' },
    ]) {
      await page.request.patch(`${BASE}/api/users/${user.id}`, { ...api, data })
      expect(await stored(), JSON.stringify(data)).toMatchObject({ name: 'Other', requestedPerson: null, person: null, role: 'member' })
    }
    // Their own setting still saves.
    expect((await page.request.patch(`${BASE}/api/users/${user.id}`, { ...api, data: { kinshipLanguage: 'ta' } })).status()).toBe(200)
    expect((await stored()).kinshipLanguage).toBe('ta')

    // “This is me” checks who is asked for: not someone who already has an account…
    await page.goto(`${BASE}/me`)
    await page.locator('select[name=person]').selectOption(String(taken))
    await page.getByRole('button', { name: 'This is me' }).click()
    await expect(page.getByText('already has an account')).toBeVisible()
    expect((await stored()).requestedPerson).toBeNull()
    // …and someone free is asked for, for an admin to confirm.
    await page.goto(`${BASE}/me`)
    await page.locator('select[name=person]').selectOption(String(free.id))
    await page.getByRole('button', { name: 'This is me' }).click()
    await expect(page.getByText('Thanks! An admin will confirm who you are.')).toBeVisible()
    expect(await stored()).toMatchObject({ requestedPerson: free.id, person: null })
    await page.context().close()
  })

  test('a pending account’s session, if it still has one, opens nothing: not Payload’s own collections either', async ({ browser }) => {
    const payload = await getPayload({ config })
    const user = (await payload.find({ collection: 'users', where: { email: { equals: other.email } } })).docs[0]
    await payload.update({ collection: 'users', id: user.id, data: { status: 'active', role: 'member' } })
    const person = (await payload.find({ collection: 'people', limit: 1, depth: 0 })).docs[0]
    const page = await signedIn(browser, other)

    // Pending with a live session: an account removed before removal ended sessions (the write skips the hooks).
    const db = (payload.db as unknown as { drizzle: { run: (query: ReturnType<typeof sql>) => Promise<unknown> } }).drizzle
    await db.run(sql`update users set status = 'pending' where id = ${user.id}`)
    const stored = (await payload.findByID({ collection: 'users', id: user.id, depth: 0, showHiddenFields: true })) as { status?: string; sessions?: unknown[] }
    expect(stored.status).toBe('pending')
    expect(stored.sessions!.length).toBeGreaterThan(0)
    expect((await page.request.get(`${BASE}/api/users/me`, api)).status()).toBe(403)

    // It can't be kept alive…
    expect.soft((await page.request.post(`${BASE}/api/users/refresh-token`, api)).status()).toBe(403)
    // …and writes and reads nothing, in our collections or in the ones Payload adds for its admin panel.
    const key = 'e2e-pending-preference'
    const lock = { document: { relationTo: 'people', value: person.id }, user: { relationTo: 'users', value: user.id } }
    expect.soft((await page.request.post(`${BASE}/api/payload-preferences/${key}`, { ...api, data: { value: { planted: true } } })).status()).toBe(403)
    expect.soft((await page.request.get(`${BASE}/api/payload-preferences/${key}`, api)).status()).toBe(403)
    expect.soft((await page.request.delete(`${BASE}/api/payload-preferences/${key}`, api)).status()).toBe(403)
    expect.soft((await page.request.post(`${BASE}/api/payload-preferences`, { ...api, data: { key, value: { planted: true } } })).status()).toBe(403)
    expect.soft((await page.request.get(`${BASE}/api/payload-preferences`, api)).status()).toBe(403)
    expect.soft((await page.request.post(`${BASE}/api/payload-locked-documents`, { ...api, data: lock })).status()).toBe(403)
    expect.soft((await page.request.get(`${BASE}/api/payload-locked-documents`, api)).status()).toBe(403)
    expect.soft((await page.request.get(`${BASE}/api/payload-kv`, api)).status()).toBe(403)
    expect.soft((await page.request.get(`${BASE}/api/media`, api)).status()).toBe(403)
    expect.soft((await payload.count({ collection: 'payload-preferences', where: { key: { equals: key } } })).totalDocs).toBe(0)
    expect.soft((await payload.count({ collection: 'payload-locked-documents', where: { 'user.value': { equals: user.id } } })).totalDocs).toBe(0)
    // The pages say why.
    await page.goto(`${BASE}/`)
    await expect(page).toHaveURL(/\/login\?error=pending/)
    await page.context().close()
  })

  test('Payload’s admin-panel collections are for those who can open the admin panel', async ({ browser }) => {
    const payload = await getPayload({ config })
    const person = (await payload.find({ collection: 'people', limit: 1, depth: 0 })).docs[0]
    const key = 'e2e-member-preference'

    // An active member's session still refreshes, but locks and preferences aren't theirs to touch.
    const priya = await signedIn(browser, MEMBER)
    const me = (await (await priya.request.get(`${BASE}/api/users/me`, api)).json()).user
    const lock = (userId: number) => ({ document: { relationTo: 'people', value: person.id }, user: { relationTo: 'users', value: userId } })
    expect((await priya.request.post(`${BASE}/api/payload-locked-documents`, { ...api, data: lock(me.id) })).status()).toBe(403)
    expect((await priya.request.get(`${BASE}/api/payload-locked-documents`, api)).status()).toBe(403)
    expect((await priya.request.post(`${BASE}/api/payload-preferences/${key}`, { ...api, data: { value: { planted: true } } })).status()).toBe(403)
    expect((await payload.count({ collection: 'payload-preferences', where: { key: { equals: key } } })).totalDocs).toBe(0)
    expect((await priya.request.post(`${BASE}/api/users/refresh-token`, api)).status()).toBe(200)
    await priya.context().close()

    // An admin's work as before: the admin panel keeps its preferences and its locks.
    const arjun = await signedIn(browser, ADMIN)
    const adminId = (await (await arjun.request.get(`${BASE}/api/users/me`, api)).json()).user.id
    expect((await arjun.request.post(`${BASE}/api/payload-preferences/${key}`, { ...api, data: { value: { columns: 3 } } })).status()).toBe(200)
    expect((await arjun.request.get(`${BASE}/api/payload-preferences/${key}`, api)).status()).toBe(200)
    const saved = await arjun.request.post(`${BASE}/api/payload-preferences`, { ...api, data: { key, value: { columns: 3 } } })
    expect(saved.status()).toBe(201)
    const mine = await (await arjun.request.get(`${BASE}/api/payload-preferences?where[key][equals]=${key}&depth=0`, api)).json()
    expect(mine.docs).toMatchObject([{ key, value: { columns: 3 }, user: { relationTo: 'users', value: adminId } }])
    await payload.delete({ collection: 'payload-preferences', where: { key: { equals: key } } })
    const locked = await arjun.request.post(`${BASE}/api/payload-locked-documents`, { ...api, data: lock(adminId) })
    expect(locked.status()).toBe(201)
    expect((await arjun.request.delete(`${BASE}/api/payload-locked-documents/${(await locked.json()).doc.id}`, api)).status()).toBe(200)
    await arjun.context().close()
  })
})
