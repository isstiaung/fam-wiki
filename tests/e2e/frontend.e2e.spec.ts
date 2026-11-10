import { test, expect } from '@playwright/test'

import { BASE } from '../helpers/session'

test.describe('Frontend', () => {
  test('sends signed-out visitors to sign in', async ({ page }) => {
    await page.goto(BASE)
    await expect(page).toHaveURL(`${BASE}/login?redirect=%2F`)
  })
})
