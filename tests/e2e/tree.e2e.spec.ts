import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// People this test creates carry this family name, so clean-up touches nothing else.
const TEST_FAMILY = 'E2E-test'
const newcomer = { email: 'newcomer-e2e@family.local', password: 'newcomer-e2e' }

const people: Record<string, { id: number; slug: string; occupation?: string | null }> = {}

async function cleanUp() {
  const payload = await getPayload({ config })
  const created = await payload.find({
    collection: 'people',
    where: {
      or: [
        { familyName: { equals: TEST_FAMILY } },
        // The placeholder parent the sibling test makes for Mohan (sample family).
        { displayName: { equals: 'Parent of Mohan' } },
      ],
    },
    draft: true,
    pagination: false,
    depth: 0,
  })
  const ids = created.docs.map((p) => p.id)
  if (ids.length) {
    await payload.delete({
      collection: 'parent-links',
      where: { or: [{ parent: { in: ids } }, { child: { in: ids } }] },
    })
    await payload.delete({
      collection: 'partnerships',
      where: { or: [{ personA: { in: ids } }, { personB: { in: ids } }] },
    })
    await payload.delete({ collection: 'people', where: { id: { in: ids } } })
  }
  await payload.delete({ collection: 'users', where: { email: { equals: newcomer.email } } })
  if (people.kavya) {
    // Put back whatever Kavya's occupation was before the edit test.
    await payload.update({
      collection: 'people',
      id: people.kavya.id,
      data: { occupation: people.kavya.occupation ?? null, _status: 'published' },
    })
  }
}

async function review(page: Page, groupText: string, button: 'Publish all' | 'Reject all') {
  await page.goto(`${BASE}/admin/review`)
  await page.locator('tbody', { hasText: groupText }).getByRole('button', { name: button }).click()
  await expect(page.getByText(button === 'Publish all' ? 'Done: published' : 'Done: rejected')).toBeVisible()
}

const section = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) })

async function addRelative(page: Page, name: string, gender: 'male' | 'female') {
  await page.getByLabel('Given name').fill(name)
  await page.getByLabel('Family name or initial (optional)').fill(TEST_FAMILY)
  await page.getByLabel(/^Gender/).selectOption(gender)
}

test.describe.serial('Growing the tree', () => {
  let priya: Page
  let arjun: Page

  test.beforeAll(async ({ browser }) => {
    const payload = await getPayload({ config })
    for (const name of ['Arjun', 'Kavya', 'Mohan', 'Divya']) {
      const found = await payload.find({ collection: 'people', where: { givenName: { equals: name } }, limit: 1 })
      const p = found.docs[0]
      people[name.toLowerCase()] = { id: p.id, slug: p.slug!, occupation: p.occupation }
    }
    await cleanUp()
    await payload.create({
      collection: 'users',
      data: { ...newcomer, name: 'Newcomer', role: 'member', status: 'active' },
      context: { trustedSetup: true },
    })
    priya = await signedIn(browser, MEMBER)
    arjun = await signedIn(browser, ADMIN)
  })

  test.afterAll(cleanUp)

  test('a new child with both parents is reviewed as one change', async () => {
    await priya.goto(`${BASE}/p/${people.arjun.slug}`)
    await priya.getByRole('link', { name: 'Add a relative' }).click()
    await priya.getByLabel('They are').selectOption('child')
    await priya.getByLabel('Other parent (for a child, optional)').selectOption({ label: 'Kavya' })
    await addRelative(priya, 'Meera', 'female')
    await priya.getByLabel('Born (optional)').fill('2023')
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya.getByText('The new relative will appear once an admin approves it')).toBeVisible()
    await expect(section(priya, 'Children')).not.toContainText('Meera')

    await review(arjun, '3 changes submitted together', 'Publish all')

    await priya.goto(`${BASE}/p/${people.arjun.slug}`)
    const meera = section(priya, 'Children').locator('li', { hasText: 'Meera' })
    await expect(meera).toContainText('niece') // Priya is Meera's aunt
    await priya.goto(`${BASE}/p/${people.kavya.slug}`)
    await expect(section(priya, 'Children')).toContainText('Meera')
  })

  test('a sibling for someone with no recorded parents gets a placeholder parent', async () => {
    await priya.goto(`${BASE}/people/new?relative=${people.mohan.id}&relation=sibling`)
    await addRelative(priya, 'Sunil', 'male')
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya.getByText('The new relative will appear once an admin approves it')).toBeVisible()

    // Members can't see Mohan (Usha's divorced husband) in relationships, but his page works.
    await review(arjun, '4 changes submitted together', 'Publish all')
    await arjun.goto(`${BASE}/p/${people.mohan.slug}`)
    await expect(section(arjun, 'Siblings')).toContainText('Sunil')
    await expect(section(arjun, 'Parents')).toContainText('Parent of Mohan')
  })

  test('edits to someone’s details go live after review', async () => {
    await priya.goto(`${BASE}/p/${people.kavya.slug}/details`)
    await priya.getByLabel('Occupation (optional)').fill('Teacher')
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya.getByText('Your changes will go live once an admin approves them')).toBeVisible()
    await expect(priya.locator('.facts', { hasText: 'Teacher' })).toHaveCount(0)

    await arjun.goto(`${BASE}/admin/review`)
    await arjun.locator('tr', { hasText: 'Kavya' }).getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Done: published')).toBeVisible()

    await priya.reload()
    await expect(priya.locator('.facts')).toContainText('Teacher')
  })

  test('"this is me" links an account once an admin confirms', async ({ browser }) => {
    const newbie = await signedIn(browser, newcomer)
    await expect(newbie.getByText('Find yourself in the tree')).toBeVisible()
    await newbie.goto(`${BASE}/me`)
    await newbie.getByLabel(/Find yourself/).selectOption({ label: 'Mohan' })
    await newbie.getByRole('button', { name: 'This is me' }).click()
    await expect(newbie.getByText('You said you’re Mohan')).toBeVisible()

    await arjun.goto(`${BASE}/admin/review`)
    await arjun.locator('tr', { hasText: 'says they are' }).getByRole('button', { name: 'Publish' }).click()
    await expect(arjun.getByText('Done: published')).toBeVisible()

    await newbie.goto(`${BASE}/`)
    await expect(newbie.locator('.page-title')).toHaveText('Hello, Mohan')
  })

  test('rejecting a change set removes all of it', async () => {
    await priya.goto(`${BASE}/people/new?relative=${people.divya.id}&relation=partner`)
    await addRelative(priya, 'Ganesh', 'male')
    await priya.getByRole('button', { name: 'Send for review' }).click()
    await expect(priya.getByText('The new relative will appear once an admin approves it')).toBeVisible()

    await review(arjun, 'Ganesh', 'Reject all')

    const payload = await getPayload({ config })
    const ganesh = await payload.find({
      collection: 'people',
      where: { and: [{ givenName: { equals: 'Ganesh' } }, { familyName: { equals: TEST_FAMILY } }] },
      draft: true,
    })
    expect(ganesh.totalDocs).toBe(0)
  })
})
