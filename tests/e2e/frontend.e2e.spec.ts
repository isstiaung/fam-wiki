import { test, expect } from '@playwright/test'

test.describe('Frontend', () => {
  test('sends signed-out visitors to sign in', async ({ page }) => {
    await page.goto('http://localhost:3000')
    await expect(page).toHaveURL('http://localhost:3000/login?redirect=%2F')
  })
})
