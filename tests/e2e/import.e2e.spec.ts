import { fileURLToPath } from 'node:url'

import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, signIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`) for the admin account.
const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))
// The spreadsheet form; the GEDCOM form below it has its own Check and Import.
const sheet = (page: Page) => page.locator('form', { has: page.locator('input[name=people]') })

async function removeImported() {
  const payload = await getPayload({ config })
  const people = await payload.find({
    collection: 'people',
    where: { givenName: { in: ['Importa', 'Importb', 'Importc'] } },
    pagination: false,
    depth: 0,
  })
  const ids = people.docs.map((p) => p.id)
  if (!ids.length) return
  await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { in: ids } }, { child: { in: ids } }] } })
  await payload.delete({ collection: 'partnerships', where: { or: [{ personA: { in: ids } }, { personB: { in: ids } }] } })
  await payload.delete({ collection: 'people', where: { id: { in: ids } } })
}

test.describe('Spreadsheet import', () => {
  test.beforeAll(removeImported)
  test.afterAll(removeImported)

  test('an admin checks, imports and undoes a sheet', async ({ page }) => {
    await page.goto(`${BASE}/login?redirect=%2Fadmin%2Fimport`)
    await signIn(page, ADMIN)
    await expect(page).toHaveURL(`${BASE}/admin/import`)

    await page.locator('input[name=people]').setInputFiles(fixture('import-people.csv'))
    await page.locator('input[name=partnerships]').setInputFiles(fixture('import-partnerships.csv'))
    await sheet(page).getByRole('button', { name: 'Check' }).click()
    await expect(page.getByText('Found 3 people, 2 parent links and 1 partnership.')).toBeVisible()

    await sheet(page).getByRole('button', { name: 'Import' }).click()
    await expect(page.getByText('Imported 3 people, 2 parent links and 1 partnership.')).toBeVisible()
    // Clicking Import again would import a second copy.
    await expect(sheet(page).getByRole('button', { name: 'Import' })).toBeDisabled()

    // The imported family is live and linked.
    await page.goto(`${BASE}/people`)
    await page.getByRole('link', { name: /Importc/ }).click()
    await expect(page.locator('section', { hasText: 'Parents' })).toContainText('Importa')
    await expect(page.locator('section', { hasText: 'Parents' })).toContainText('Importb')

    await page.goto(`${BASE}/admin/import`)
    await page.locator('tr', { hasText: '3 people' }).getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Removed 3 people and their links.')).toBeVisible()
  })

  test('a sheet with mistakes is refused with row numbers', async ({ page }) => {
    await page.goto(`${BASE}/login?redirect=%2Fadmin%2Fimport`)
    await signIn(page, ADMIN)

    await page.locator('input[name=people]').setInputFiles({
      name: 'bad.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('key,given_name,father_key\nx,Ex,nobody\n'),
    })
    await sheet(page).getByRole('button', { name: 'Check' }).click()
    await expect(page.getByText('People row 2: parent key “nobody” isn’t in the sheet.')).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Import' })).toBeDisabled()
  })
})
