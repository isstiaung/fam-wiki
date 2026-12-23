import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, signIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`) for the admin account and the sample family.
const pending = { email: 'pending-e2e@family.local', password: 'pending-e2e' }

let shankarSlug: string

test.describe('Sign in', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    const shankar = await payload.find({
      collection: 'people',
      where: { givenName: { equals: 'Shankar' } },
      limit: 1,
    })
    shankarSlug = shankar.docs[0].slug!

    await payload.delete({ collection: 'users', where: { email: { equals: pending.email } } })
    await payload.create({
      collection: 'users',
      data: { ...pending, role: 'member', status: 'pending' },
      context: { trustedSetup: true },
    })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'users', where: { email: { equals: pending.email } } })
  })

  test('returns you to the page you asked for, then signs out', async ({ page }) => {
    await page.goto(`${BASE}/p/${shankarSlug}?lang=ta`)
    await expect(page).toHaveURL(/\/login\?redirect=/)

    await signIn(page, ADMIN)
    await expect(page).toHaveURL(`${BASE}/p/${shankarSlug}?lang=ta`)
    // The session cookie: hidden from scripts, not sent with other sites' requests. Over http on
    // this machine it isn't https-only; on the live site it is (tests/unit/auth.spec.ts).
    const session = (await page.context().cookies()).find((cookie) => cookie.name.endsWith('-token'))
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax', secure: false, path: '/' })
    await expect(page.locator('.page-title')).toHaveText('Shankar')
    await expect(page.locator('.kinship')).toContainText('Maama')

    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(`${BASE}/login`)
    await page.goto(`${BASE}/`)
    await expect(page).toHaveURL(/\/login/)
  })

  test('tells a pending account its request is waiting', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await signIn(page, pending)
    await expect(page.locator('.notice')).toContainText('request has been sent')
    await page.goto(`${BASE}/`)
    await expect(page).toHaveURL(/\/login/)
  })

  test('rejects a wrong password', async ({ page }) => {
    await page.goto(`${BASE}/login`)
    await signIn(page, { email: ADMIN.email, password: 'wrong' })
    await expect(page.locator('.notice')).toContainText('didn’t match')
  })
})
