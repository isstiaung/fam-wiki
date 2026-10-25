import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, signIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`): Arjun is an admin who reads labels in Tamil.

type Overrides = { language: 'en' | 'ta' | 'te' | 'hi'; key: string; native: string; latin?: string | null }[]

async function setOverrides(overrides: Overrides) {
  const payload = await getPayload({ config })
  await payload.updateGlobal({ slug: 'kinship-terms', data: { overrides } })
}

test.describe('Family kinship terms', () => {
  // Put the family's own overrides back afterwards.
  let saved: Overrides = []
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    const global = await payload.findGlobal({ slug: 'kinship-terms' })
    saved = (global.overrides ?? []).map(({ language, key, native, latin }) => ({ language, key, native, latin }))
  })
  test.afterAll(() => setOverrides(saved))

  test('a family override replaces the built-in term', async ({ page }) => {
    const payload = await getPayload({ config })
    const ammaPaati = (await payload.find({ collection: 'people', where: { givenName: { equals: 'Saraswathi' } }, limit: 1 })).docs[0]

    await page.goto(`${BASE}/login?redirect=${encodeURIComponent(`/p/${ammaPaati.slug}`)}`)
    await signIn(page, ADMIN)

    const badge = page.locator('.kinship')
    await expect(badge).toContainText('Paati')
    await expect(badge).toContainText('Term key: M.M') // shown to admins

    await setOverrides([...saved, { language: 'ta', key: 'M.M', native: 'அம்மம்மா', latin: 'Ammamma' }])
    await page.reload()
    await expect(badge).toContainText('அம்மம்மா')
    await expect(badge).toContainText('Ammamma')
  })
})
