import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import { pendingChanges } from '../../src/lib/moderation.js'
import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// People this test creates carry this family name, so clean-up touches nothing else.
const TEST_FAMILY = 'E2E-fast'
// Posts this test tries to make carry this title.
const TEST_TITLE = 'E2E fast path post'

type Ref = { id: number; slug: string }
const people: Record<string, Ref> = {}

async function cleanUp() {
  const payload = await getPayload({ config })
  const created = await payload.find({
    collection: 'people',
    where: { familyName: { equals: TEST_FAMILY } },
    draft: true,
    pagination: false,
    depth: 0,
  })
  const ids = created.docs.map((p) => p.id)
  await payload.delete({ collection: 'entries', where: { title: { equals: TEST_TITLE } } })
  if (ids.length) {
    await payload.delete({ collection: 'articles', where: { person: { in: ids } } })
    await payload.delete({
      collection: 'parent-links',
      where: { or: [{ parent: { in: ids } }, { child: { in: ids } }] },
    })
    await payload.delete({ collection: 'people', where: { id: { in: ids } } })
  }
  // The link a refused live save must not leave behind (see "together or not at all").
  if (people.usha && people.aditi) {
    await payload.delete({
      collection: 'parent-links',
      where: { and: [{ parent: { equals: people.usha.id } }, { child: { equals: people.aditi.id } }] },
    })
  }
}

const section = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) })

/** The record's change waiting in the review queue, if any. */
async function waiting(collection: 'people' | 'entries', id: number) {
  const payload = await getPayload({ config })
  return (await pendingChanges(payload)).filter((c) => c.collection === collection && c.id === String(id))
}

async function personNamed(givenName: string) {
  const payload = await getPayload({ config })
  const found = await payload.find({
    collection: 'people',
    where: { and: [{ givenName: { equals: givenName } }, { familyName: { equals: TEST_FAMILY } }] },
    draft: true,
    depth: 0,
  })
  return found.docs[0]
}

test.describe.serial('Admins publish straight away', () => {
  let arjun: Page
  let priya: Page

  test.beforeAll(async ({ browser }) => {
    const payload = await getPayload({ config })
    for (const name of ['Mohan', 'Usha', 'Bala', 'Lakshmi', 'Arjun', 'Priya', 'Aditi']) {
      const found = await payload.find({ collection: 'people', where: { givenName: { equals: name } }, limit: 1 })
      people[name.toLowerCase()] = { id: found.docs[0].id, slug: found.docs[0].slug! }
    }
    await cleanUp()
    arjun = await signedIn(browser, ADMIN)
    priya = await signedIn(browser, MEMBER)
  })

  test.afterAll(cleanUp)

  test('an admin’s new relative and their link go live at once, credited to the admin', async () => {
    await arjun.goto(`${BASE}/people/new?relative=${people.mohan.id}&relation=child`)
    await expect(arjun.getByLabel('Send to the review queue instead')).not.toBeChecked()
    await arjun.getByLabel('Given name').fill('Nila')
    await arjun.getByLabel('Family name or initial (optional)').fill(TEST_FAMILY)
    await arjun.getByLabel(/^Gender/).selectOption('female')
    await arjun.getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Published. The new relative is in the tree.')).toBeVisible()
    await expect(section(arjun, 'Children')).toContainText('Nila')

    const nila = await personNamed('Nila')
    expect(nila._status).toBe('published')
    people.nila = { id: nila.id, slug: nila.slug! }
    expect(await waiting('people', nila.id)).toEqual([])
    const payload = await getPayload({ config })
    const link = await payload.find({ collection: 'parent-links', where: { child: { equals: nila.id } }, depth: 0 })
    expect(link.docs.map((l) => l._status)).toEqual(['published'])

    // Members see her straight away too.
    await priya.goto(`${BASE}/p/${nila.slug}`)
    await expect(priya.locator('.page-title')).toHaveText(/Nila/)

    await arjun.goto(`${BASE}/recent`)
    await expect(arjun.locator('.changes li', { hasText: 'Nila' }).first()).toContainText('Arjun')
  })

  test('an admin’s edit to someone’s details is live at once and in the history', async () => {
    await arjun.goto(`${BASE}/p/${people.nila.slug}/details`)
    await arjun.getByLabel('Occupation (optional)').fill('Architect')
    await arjun.getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Published. The changes are live.')).toBeVisible()
    await expect(arjun.locator('.facts')).toContainText('Architect')
    expect(await waiting('people', people.nila.id)).toEqual([])

    await priya.goto(`${BASE}/p/${people.nila.slug}`)
    await expect(priya.locator('.facts')).toContainText('Architect')

    await arjun.goto(`${BASE}/recent`)
    const change = arjun.locator('.changes li', { hasText: 'Nila' }).first()
    await expect(change).toContainText(/Updated|Edited|Changed/i)
    await expect(change).toContainText('Arjun')
  })

  test('an admin’s memory and article go live at once', async () => {
    await arjun.goto(`${BASE}/add?person=${people.nila.id}`)
    await arjun.getByLabel('Title (optional)').fill(TEST_TITLE)
    await arjun.getByLabel('What happened?').fill('Nila drew the plans for the new house.')
    await arjun.getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Published. Your post is on the page for everyone.')).toBeVisible()
    await priya.goto(`${BASE}/p/${people.nila.slug}`)
    await expect(priya.locator('.entry', { hasText: TEST_TITLE })).toContainText('Arjun')

    await arjun.goto(`${BASE}/p/${people.nila.slug}/edit`)
    const editor = arjun.locator('.editor-frame [contenteditable="true"]')
    await editor.click()
    await arjun.keyboard.type('Nila grew up in Chennai.')
    await expect(arjun.locator('input[name=markdown]')).toHaveValue(/Chennai/)
    await arjun.getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Published. Your edit is live.')).toBeVisible()
    await priya.goto(`${BASE}/p/${people.nila.slug}/history`)
    await expect(priya.locator('.history')).toContainText('Arjun')
    await priya.goto(`${BASE}/p/${people.nila.slug}`)
    await expect(priya.locator('.article')).toContainText('Nila grew up in Chennai.')
  })

  test('an admin can send a change to the review queue instead', async () => {
    await arjun.goto(`${BASE}/p/${people.nila.slug}/details`)
    await arjun.getByLabel('Occupation (optional)').fill('Painter')
    await arjun.getByLabel('Send to the review queue instead').check()
    await arjun.getByRole('button', { name: 'Send for review' }).click()
    await expect(arjun.getByText('Sent to the review queue.')).toBeVisible()
    await expect(arjun.locator('.facts')).toContainText('Architect')

    const queued = await waiting('people', people.nila.id)
    expect(queued).toHaveLength(1)
    expect(queued[0].submittedBy?.name).toBe('Arjun')

    // It's in the queue like anyone's; publish it from there.
    await arjun.goto(`${BASE}/admin/review`)
    await arjun.locator('tr', { hasText: 'Nila' }).getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Done: published')).toBeVisible()
    await arjun.goto(`${BASE}/p/${people.nila.slug}`)
    await expect(arjun.locator('.facts')).toContainText('Painter')
  })

  test('a member’s flow is unchanged, and an admin’s edit on top of it waits with it', async () => {
    await priya.goto(`${BASE}/p/${people.nila.slug}/details`)
    await expect(priya.getByLabel('Send to the review queue instead')).toHaveCount(0)
    await expect(priya.getByRole('button', { name: 'Publish' })).toHaveCount(0)
    await priya.getByLabel('Occupation (optional)').fill('Doctor')
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya.getByText('Your changes will go live once an admin approves them')).toBeVisible()
    expect((await waiting('people', people.nila.id))[0].submittedBy?.name).toBe('Priya')

    // Publishing the admin's edit now would put Priya's unreviewed change live: it waits too.
    await arjun.goto(`${BASE}/p/${people.nila.slug}/details`)
    await expect(arjun.getByText('Priya’s change to this is waiting for review')).toBeVisible()
    await expect(arjun.getByLabel('Send to the review queue instead')).toHaveCount(0)
    await arjun.getByLabel(/What people call them/).fill('Nilu')
    await arjun.getByRole('button', { name: 'Send for review' }).click()
    await expect(arjun.getByText('Sent to the review queue along with the change that was already waiting')).toBeVisible()
    await expect(arjun.locator('.facts')).toContainText('Painter')
    await expect(arjun.locator('.facts')).not.toContainText('Doctor')
    expect(await waiting('people', people.nila.id)).toHaveLength(1)

    await arjun.goto(`${BASE}/admin/review`)
    await arjun.locator('tr', { hasText: 'Nila' }).getByRole('button', { name: 'Reject' }).click()
    await expect(arjun.getByText('Done: rejected')).toBeVisible()
  })

  test('an admin’s change set goes live together or not at all', async () => {
    // Aditi already has Arjun as a parent: the first link (Usha) is fine, the
    // second (Arjun again) is refused, so the first must be taken back.
    await arjun.goto(`${BASE}/people/new?relative=${people.usha.id}&relation=child`)
    await arjun.getByLabel('Other parent (for a child, optional)').selectOption({ label: 'Arjun' })
    await arjun.getByLabel(/Someone already in the tree/).selectOption({ label: 'Aditi' })
    await arjun.getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('This parent link already exists.')).toBeVisible()

    const payload = await getPayload({ config })
    const links = await payload.find({
      collection: 'parent-links',
      where: { and: [{ parent: { equals: people.usha.id } }, { child: { equals: people.aditi.id } }] },
      draft: true,
      depth: 0,
    })
    expect(links.totalDocs).toBe(0)
  })
})

test.describe.serial('Viewing the wiki as a member', () => {
  let arjun: Page

  test.beforeAll(async ({ browser }) => {
    const payload = await getPayload({ config })
    for (const name of ['Usha', 'Bala', 'Lakshmi', 'Arjun', 'Priya']) {
      const found = await payload.find({ collection: 'people', where: { givenName: { equals: name } }, limit: 1 })
      people[name.toLowerCase()] = { id: found.docs[0].id, slug: found.docs[0].slug! }
    }
    arjun = await signedIn(browser, ADMIN)
  })

  test.afterAll(async () => {
    await arjun.context().clearCookies({ name: 'fw_view_as' })
    await cleanUp()
  })

  test('hides a divorce and an adoption’s birth parents, with a banner and the way back', async () => {
    await arjun.goto(`${BASE}/p/${people.usha.slug}`)
    await expect(section(arjun, 'Partners')).toContainText('Mohan')
    await arjun.goto(`${BASE}/p/${people.bala.slug}`)
    await expect(section(arjun, 'Parents')).toContainText('Lakshmi')

    await arjun.getByRole('button', { name: 'View as a member' }).click()
    const banner = arjun.locator('.viewing-as')
    await expect(banner).toContainText('You’re seeing the wiki as a family member sees it.')
    await expect(section(arjun, 'Parents')).not.toContainText('Lakshmi')
    await expect(section(arjun, 'Parents')).toContainText('Suresh')
    await expect(arjun.getByRole('link', { name: 'Review queue' })).toHaveCount(0)
    await expect(arjun.getByRole('link', { name: 'Help fill in' })).toBeVisible()

    await arjun.goto(`${BASE}/p/${people.usha.slug}`)
    await expect(banner).toBeVisible()
    await expect(arjun.locator('.page')).not.toContainText('Mohan')
    await arjun.goto(`${BASE}/missing`)
    await expect(arjun.locator('.page-title')).toHaveText('Help fill in')

    await banner.getByRole('button', { name: 'Back to admin view' }).click()
    await expect(banner).toHaveCount(0)
    await expect(arjun.locator('.page-title')).toHaveText('What’s missing')
  })

  test('is look-only: a write is refused, while the API still sees the admin', async () => {
    await arjun.goto(`${BASE}/p/${people.usha.slug}`)
    await arjun.getByRole('button', { name: 'View as a member' }).click()
    await expect(arjun.locator('.viewing-as')).toBeVisible()

    await arjun.goto(`${BASE}/add?person=${people.usha.id}`)
    await expect(arjun.getByRole('button', { name: 'Send for review' })).toBeVisible()
    await arjun.getByLabel('Title (optional)').fill(TEST_TITLE)
    await arjun.getByLabel('What happened?').fill('Written while viewing as a member.')
    await arjun.getByRole('button', { name: 'Send for review' }).click()
    await expect(arjun.locator('.viewing-as')).toContainText('Nothing was saved')
    await expect(arjun).toHaveURL(/viewOnly=1/)

    const payload = await getPayload({ config })
    const made = await payload.find({ collection: 'entries', where: { title: { equals: TEST_TITLE } }, draft: true })
    expect(made.totalDocs).toBe(0)

    // Payload's API never sees the preview: the admin can still read hidden relationships.
    const api = await arjun.request.get(`${BASE}/api/partnerships?where[endReason][equals]=divorce&depth=0`, {
      headers: { Origin: BASE }, // what a browser on our site would send
    })
    expect(api.status()).toBe(200)
    expect((await api.json()).totalDocs).toBeGreaterThan(0)

    await arjun.locator('.viewing-as').getByRole('button', { name: 'Back to admin view' }).click()
    await expect(arjun.locator('.viewing-as')).toHaveCount(0)
    await expect(arjun).not.toHaveURL(/viewOnly/)
  })

  test('can be one relative: their kinship words, from their place in the tree', async () => {
    await arjun.goto(`${BASE}/p/${people.priya.slug}`)
    await arjun.getByRole('button', { name: 'See the wiki as Priya' }).click()
    await expect(arjun.locator('.viewing-as')).toContainText('You’re seeing the wiki as Priya sees it.')
    await expect(arjun.locator('.kinship')).toContainText('This is you')

    await arjun.goto(`${BASE}/p/${people.arjun.slug}`)
    await expect(arjun.locator('.kinship')).toContainText(/brother/i)

    await arjun.locator('.viewing-as').getByRole('button', { name: 'Back to admin view' }).click()
    await expect(arjun.locator('.kinship')).toContainText('This is you')
  })
})
