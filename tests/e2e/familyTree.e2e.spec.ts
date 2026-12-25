import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { BASE, MEMBER, signIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Priya is a member; her labels are in English.
const ids: Record<string, number> = {}

// The sample family has no loop, so the test that needs one makes its own
// people, with this family name so clean-up touches nothing else:
//
//   Top + TopPartner ─┬─ A (+ APartner) ── P1 ─┬─ C
//                     └─ B (+ BPartner) ── P2 ─┘
const LOOP_FAMILY = 'E2E-loop'
const loop: Record<string, number> = {}

async function cleanUp() {
  const payload = await getPayload({ config })
  const made = await payload.find({
    collection: 'people',
    where: { familyName: { equals: LOOP_FAMILY } },
    draft: true,
    pagination: false,
    depth: 0,
  })
  const madeIds = made.docs.map((p) => p.id)
  if (!madeIds.length) return
  await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { in: madeIds } }, { child: { in: madeIds } }] } })
  await payload.delete({ collection: 'partnerships', where: { or: [{ personA: { in: madeIds } }, { personB: { in: madeIds } }] } })
  await payload.delete({ collection: 'people', where: { id: { in: madeIds } } })
}

async function makeLoop() {
  const payload = await getPayload({ config })
  const people: [string, 'male' | 'female'][] = [
    ['Top', 'male'],
    ['TopPartner', 'female'],
    ['A', 'female'],
    ['APartner', 'male'],
    ['B', 'male'],
    ['BPartner', 'female'],
    ['P1', 'male'],
    ['P2', 'female'],
    ['C', 'female'],
  ]
  for (const [givenName, gender] of people) {
    const doc = await payload.create({
      collection: 'people',
      data: { givenName, familyName: LOOP_FAMILY, gender, _status: 'published' },
    })
    loop[givenName] = doc.id
  }
  const couples: [string, string, string[]][] = [
    ['Top', 'TopPartner', ['A', 'B']],
    ['A', 'APartner', ['P1']],
    ['B', 'BPartner', ['P2']],
    ['P1', 'P2', ['C']],
  ]
  for (const [a, b, children] of couples) {
    await payload.create({ collection: 'partnerships', data: { personA: loop[a], personB: loop[b], _status: 'published' } })
    for (const parent of [a, b]) {
      for (const child of children) {
        await payload.create({
          collection: 'parent-links',
          data: { parent: loop[parent], child: loop[child], kind: 'biological', _status: 'published' },
        })
      }
    }
  }
}

test.describe('Family tree', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    for (const name of ['Aditi', 'Kavya']) {
      const found = await payload.find({ collection: 'people', where: { givenName: { equals: name } }, limit: 1 })
      ids[name] = found.docs[0].id
    }
    await cleanUp()
    await makeLoop()
  })

  test.afterAll(cleanUp)

  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/login?redirect=%2Ftree`)
    await signIn(page, MEMBER)
    await expect(page).toHaveURL(`${BASE}/tree`)
  })

  test('centres on you and labels everyone by how they relate to you', async ({ page }) => {
    const tree = page.getByTestId('family-tree')
    await expect(tree.locator('.card', { hasText: 'Priya' })).toContainText('you')
    await expect(tree.locator('.card', { hasText: 'Arjun' })).toContainText('brother')
    await expect(tree.locator('.card', { hasText: 'Kumar' })).toContainText('father')
  })

  test('draws a branch that appears twice only once, with a toggle for the repeat', async ({ page }) => {
    await page.goto(`${BASE}/tree?main=${loop.C}`)
    const tree = page.getByTestId('family-tree')
    await expect(tree.locator('.card', { hasText: `C ${LOOP_FAMILY}` }).first()).toBeVisible()
    // Top is three steps above C by two routes: through P1 and A, and through P2 and B.
    await expect(tree.locator('.card', { hasText: `Top ${LOOP_FAMILY}` })).toHaveCount(1)
    await expect(tree.locator('.f3-toggle-div').first()).toBeVisible()
    await expect(page.getByTestId('tree-repeated-note')).toBeVisible()

    // A tree without a loop has nothing to toggle.
    await page.goto(`${BASE}/tree?main=${ids.Aditi}`)
    await expect(tree.locator('.card', { hasText: 'Aditi' }).first()).toBeVisible()
    await expect(tree.locator('.card', { hasText: 'Srinivasan' })).toHaveCount(1)
    await expect(tree.locator('.f3-toggle-div')).toHaveCount(0)
    await expect(page.getByTestId('tree-repeated-note')).toHaveCount(0)
    await expect(page.getByText(/appear twice/)).toHaveCount(0)
  })

  test('clicking someone centres the tree on them', async ({ page }) => {
    await page.goto(`${BASE}/tree?main=${ids.Aditi}`)
    await page.getByTestId('family-tree').locator('.card', { hasText: 'Kavya' }).first().click()
    await expect(page).toHaveURL(new RegExp(`/tree\\?main=${ids.Kavya}`))
    await expect(page.getByText('Centred on')).toContainText('Kavya')
  })
})
