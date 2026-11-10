import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`): Arjun is an admin, Priya (his sister) a member.
// Mani has no birth date, so nobody knows whether he's Kumar's elder or younger brother.

const TEST_FAMILY = 'E2E-missing'

async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'people', where: { familyName: { equals: TEST_FAMILY } } })
}

test.describe('What’s missing', () => {
  test.beforeAll(async () => {
    await cleanUp()
    // A second, unconnected "Kumar": the kind of copy a spreadsheet import leaves behind.
    const payload = await getPayload({ config })
    await payload.create({
      collection: 'people',
      data: { givenName: 'Kumar', familyName: TEST_FAMILY, gender: 'male', _status: 'published' },
    })
  })
  test.afterAll(cleanUp)

  test('admins see the whole family’s gaps, with Mani’s age question', async ({ browser }) => {
    const page = await signedIn(browser, ADMIN)
    await page.getByRole('link', { name: 'See what’s missing' }).click()
    await expect(page).toHaveURL(`${BASE}/missing`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What’s missing')
    await expect(page.getByRole('region', { name: 'How complete the family is' })).toContainText('have a birth year')

    const question = page.locator('#ageOrder li').filter({ hasText: 'Is Mani older or younger than Kumar?' })
    await expect(question).toBeVisible()
    // Arjun reads Tamil: the example is his own periyappa-or-chithappa.
    await expect(question).toContainText('what you call Mani: பெரியப்பா / சித்தப்பா (Periyappa / Chithappa)')

    // Warnings are for admins: the stray copy of Kumar is flagged.
    await expect(page.getByRole('heading', { name: 'Worth a second look' })).toBeVisible()
    await expect(page.locator('#duplicate')).toContainText(`Kumar ${TEST_FAMILY}`)

    // The fix link goes straight to Mani's details.
    await question.getByRole('link', { name: 'Add birth year or order' }).click()
    await expect(page).toHaveURL(/\/p\/mani-[a-z0-9]+\/details$/)
  })

  test('admins can narrow to a branch and a kind', async ({ browser }) => {
    const page = await signedIn(browser, ADMIN)
    await page.goto(`${BASE}/missing`)
    await page.getByLabel('Branch').selectOption({ label: 'Kumar’s family' })
    await page.getByRole('button', { name: 'Show' }).click()
    await expect(page).toHaveURL(/\/missing\?branch=\d+$/)
    await expect(page.getByRole('region', { name: 'How complete the family is' })).toContainText('Kumar’s family')
    // Mani isn't Kumar's descendant, so his question isn't in this branch.
    await expect(page.locator('#ageOrder')).toHaveCount(0)

    await page.getByRole('navigation', { name: 'Kinds of gap' }).getByRole('link', { name: /^Photo/ }).click()
    await expect(page).toHaveURL(/branch=\d+&kind=photo$/)
    await expect(page.locator('#photo li').first()).toBeVisible()
    await expect(page.locator('.gap-group')).toHaveCount(1)
  })

  test('members get a lighter list about their close family, not the admin version', async ({ browser }) => {
    const page = await signedIn(browser, MEMBER)
    const nav = page.locator('.sidebar')
    await expect(nav.getByRole('link', { name: 'What’s missing' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'See what’s missing' })).toHaveCount(0)

    await nav.getByRole('link', { name: 'Help fill in' }).click()
    await expect(page).toHaveURL(`${BASE}/missing`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Help fill in')
    // Mani is Priya's periyappa or chithappa, so she may know.
    await expect(page.locator('#ageOrder')).toContainText('Is Mani older or younger than Kumar?')

    // None of the admin view: no summary, branches, warnings or family-wide gaps.
    await expect(page.getByRole('region', { name: 'How complete the family is' })).toHaveCount(0)
    await expect(page.getByLabel('Branch')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Worth a second look' })).toHaveCount(0)
    await expect(page.locator('#duplicate, #parents, #placeholder')).toHaveCount(0)
    await expect(page.locator('.main')).not.toContainText(TEST_FAMILY)

    // Asking for an admin-only kind or a branch by URL doesn't help.
    await page.goto(`${BASE}/missing?kind=duplicate&branch=1`)
    await expect(page.locator('#duplicate')).toHaveCount(0)
    await expect(page.getByText('Nothing to fix here.')).toBeVisible()
  })
})
