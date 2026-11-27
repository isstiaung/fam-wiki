import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, signIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`) for the admin account.
const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))
const SHEET = 'E2E re-import sheet'
const form = (page: Page) => page.locator('form', { has: page.locator('input[name=people]') })
// Set to a folder to keep screenshots of the preview (desktop and phone).
const SCREENSHOTS = process.env.SCREENSHOT_DIR

async function person(key: string) {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'people',
    where: { and: [{ importSource: { equals: SHEET } }, { importKey: { equals: key } }] },
    depth: 0,
    overrideAccess: true,
  })
  return docs[0]
}

async function cleanUp() {
  const payload = await getPayload({ config })
  const people = await payload.find({
    collection: 'people',
    where: { importSource: { equals: SHEET } },
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  const ids = people.docs.map((p) => p.id)
  const changeSets = [...new Set(people.docs.map((p) => p.changeSet).filter((c): c is string => !!c))]
  if (ids.length) {
    await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { in: ids } }, { child: { in: ids } }] }, overrideAccess: true })
    await payload.delete({ collection: 'partnerships', where: { or: [{ personA: { in: ids } }, { personB: { in: ids } }] }, overrideAccess: true })
    await payload.delete({ collection: 'people', where: { id: { in: ids } }, overrideAccess: true })
  }
  await payload.delete({ collection: 'imports', where: { or: [{ source: { equals: SHEET } }, { changeSet: { in: changeSets } }] }, overrideAccess: true })
  await payload.delete({ collection: 'import-sources', where: { name: { equals: SHEET } }, overrideAccess: true })
}

async function check(page: Page, people: string | { name: string; mimeType: string; buffer: Buffer }) {
  // Enabled once hydrated; typing before that would be reset.
  await expect(form(page).getByRole('button', { name: 'Check files' })).toBeEnabled()
  await form(page).getByLabel('Sheet name').fill(SHEET)
  await form(page).locator('input[name=people]').setInputFiles(people)
  await form(page).locator('input[name=partnerships]').setInputFiles(fixture('reimport-partnerships.csv'))
  await form(page).getByRole('button', { name: 'Check files' }).click()
}

test.describe('Re-importing a sheet', () => {
  test.beforeAll(cleanUp)
  test.afterAll(cleanUp)

  test('updates the people it added, keeps wiki edits unless asked, and undoes back to before', async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto(`${BASE}/login?redirect=%2Fadmin%2Fimport`)
    await signIn(page, ADMIN)
    await expect(page).toHaveURL(`${BASE}/admin/import`, { timeout: 30_000 })

    // First import: everyone is new.
    await check(page, fixture('reimport-people.csv'))
    const preview = form(page).getByRole('region', { name: 'What importing will change' })
    await expect(form(page).getByRole('heading', { name: 'What importing will add' })).toBeVisible()
    await expect(form(page).locator('.fw-stats')).toContainText('3 new people')
    await form(page).getByRole('button', { name: 'Import', exact: true }).click()
    await expect(form(page).getByText('Done: 3 people added, 0 updated, 2 parent links and 1 partnership added.')).toBeVisible({ timeout: 30_000 })

    // Someone edits Reimportc in the wiki.
    const payload = await getPayload({ config })
    const c = await person('rc')
    await payload.update({ collection: 'people', id: c.id, data: { occupation: 'Doctor', _status: 'published' }, overrideAccess: true })

    // Meanwhile in the sheet: Reimporta's birth year is corrected, Reimportc's
    // occupation changed (so did the wiki's), and a granddaughter is added.
    const sheet = fs
      .readFileSync(fixture('reimport-people.csv'), 'utf8')
      .replace('ra,Reimporta,,M,1930', 'ra,Reimporta,,M,1929')
      .replace('Pune,Engineer', 'Pune,Architect')
      .concat('rd,Reimportd,,F,1990,,yes,rc,,,Pune,\n')
    await page.reload()
    await check(page, { name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(sheet) })

    await expect(preview).toBeVisible()
    const stats = preview.locator('.fw-stats')
    await expect(stats).toContainText('1 new person')
    await expect(stats).toContainText('2 updated')
    await expect(stats).toContainText('1 unchanged')
    await expect(stats).toContainText('1 link added')
    await expect(stats).toContainText('0 no longer in the sheet')
    await expect(stats).toContainText('0 skipped')

    const a = preview.locator('.fw-person-diff', { hasText: 'Reimporta' })
    await expect(a.locator('li')).toHaveCount(1)
    await expect(a.locator('li')).toHaveText('Born1930 → 1929')
    const cDiff = preview.locator('.fw-person-diff', { hasText: 'Reimportc' })
    await expect(cDiff.locator('li')).toHaveCount(1)
    await expect(cDiff).toContainText('Changed in the wiki since the last import')
    await expect(cDiff.getByLabel('Keep the wiki’s: Doctor')).toBeChecked()
    await expect(preview.getByText('New people (1)')).toBeVisible()
    await expect(preview.getByText('Reimportd: birth child of Reimportc')).toBeVisible()
    await expect(preview.locator('.fw-person-diff')).toHaveCount(2)

    if (SCREENSHOTS) {
      await page.setViewportSize({ width: 1366, height: 900 })
      await preview.screenshot({ path: `${SCREENSHOTS}/reimport-preview-desktop.png` })
      await page.screenshot({ path: `${SCREENSHOTS}/reimport-page-desktop.png`, fullPage: true })
      await page.setViewportSize({ width: 390, height: 844 })
      await preview.screenshot({ path: `${SCREENSHOTS}/reimport-preview-phone.png` })
      await page.setViewportSize({ width: 1280, height: 720 })
    }

    // Take the sheet's occupation over the wiki's, and import.
    await cDiff.getByLabel('Use the sheet’s: Architect').check()
    await form(page).getByRole('button', { name: 'Import', exact: true }).click()
    await expect(form(page).getByText('Done: 1 person added, 2 updated, 1 parent link and 0 partnerships added.')).toBeVisible({ timeout: 30_000 })
    expect((await person('ra')).birth?.value).toBe('1929')
    expect((await person('rc')).occupation).toBe('Architect')
    expect(await person('rd')).toBeTruthy()

    // Undo the re-import: the earlier values come back, nobody who was there before goes.
    await page.reload()
    await page.locator('tr', { hasText: '1 person added, 2 updated' }).getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Removed 1 person and their links. Put back the earlier details of 2 people.')).toBeVisible({ timeout: 30_000 })
    expect((await person('ra')).birth?.value).toBe('1930')
    expect((await person('rc')).occupation).toBe('Doctor')
    expect(await person('rd')).toBeUndefined()
    expect(await person('rb')).toBeTruthy()

    // Checking again shows the same changes as before the import.
    await check(page, { name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(sheet) })
    await expect(preview.locator('.fw-stats')).toContainText('2 updated')

    // The first import can now be undone too.
    await page.reload()
    await page.locator('tr', { hasText: '3 people added' }).getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Removed 3 people and their links.')).toBeVisible({ timeout: 30_000 })
    expect(await person('ra')).toBeUndefined()
  })
})
