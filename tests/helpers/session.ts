import { expect, type Browser, type Page } from '@playwright/test'

/** The dev server under test; set E2E_BASE_URL to run against another port. */
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

// Dev-seed accounts (`pnpm seed`).
export const ADMIN = { email: 'admin@family.local', password: 'family' }
export const MEMBER = { email: 'member@family.local', password: 'member' }

/** Fill in the app's sign-in form on the current page. */
export async function signIn(page: Page, user: { email: string; password: string }) {
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** A fresh browser context signed in as `user`, on the home page. */
export async function signedIn(browser: Browser, user: { email: string; password: string }) {
  const page = await (await browser.newContext()).newPage()
  await page.goto(`${BASE}/login`)
  await signIn(page, user)
  await expect(page).toHaveURL(`${BASE}/`)
  return page
}
