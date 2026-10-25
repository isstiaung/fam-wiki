import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { BASE, MEMBER, signIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`).
const created: { entries: number[]; articles: number[]; media: number[] } = { entries: [], articles: [], media: [] }

async function cleanUp() {
  const payload = await getPayload({ config })
  for (const id of created.entries) await payload.delete({ collection: 'entries', id }).catch(() => {})
  for (const id of created.articles) await payload.delete({ collection: 'articles', id }).catch(() => {})
  for (const id of created.media) await payload.delete({ collection: 'media', id }).catch(() => {})
}

async function searchFor(page: Page, q: string) {
  await page.goto(`${BASE}/search?q=${encodeURIComponent(q)}`)
}

test.describe('Search', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    const find = async (name: string) =>
      (await payload.find({ collection: 'people', where: { givenName: { equals: name } }, limit: 1 })).docs[0]
    const shankar = await find('Shankar')
    const radha = await find('Radha')

    const entry = await payload.create({
      collection: 'entries',
      data: { type: 'memory', title: 'Temple festival', body: 'Shankar carried the Meenakshi kalasam.', subjects: [shankar.id], _status: 'published' },
    })
    created.entries.push(entry.id)

    const editorConfig = await editorConfigFactory.default({ config: await config })
    const article = await payload.create({
      collection: 'articles',
      data: {
        person: radha.id,
        body: convertMarkdownToLexical({ editorConfig, markdown: 'Radha grew up near the **Vaigai river**.' }),
        _status: 'published',
      },
    })
    created.articles.push(article.id)

    const photo = readFileSync(fileURLToPath(new URL('../fixtures/photo.png', import.meta.url)))
    const media = await payload.create({
      collection: 'media',
      data: { extractedText: 'Ration card issued 1972, Kumbakonam taluk' },
      file: { data: photo, mimetype: 'image/png', name: 'ration-card.png', size: photo.length },
    })
    created.media.push(media.id)
    const scan = await payload.create({
      collection: 'entries',
      data: { type: 'memory', title: 'Old documents', subjects: [shankar.id], media: [media.id], _status: 'published' },
    })
    created.entries.push(scan.id)
  })

  test.afterAll(cleanUp)

  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/login?redirect=%2Fsearch`)
    await signIn(page, MEMBER)
    await expect(page).toHaveURL(`${BASE}/search`)
  })

  test('finds people by nickname', async ({ page }) => {
    await searchFor(page, 'chellam')
    await expect(page.locator('.people')).toContainText('Aditi')
    await searchFor(page, 'thatha')
    await expect(page.locator('.people')).toContainText('Venkatesan')
  })

  test('finds stories, articles and text read from files', async ({ page }) => {
    await searchFor(page, 'kalasam')
    await expect(page.locator('.search-hits')).toContainText('Temple festival')

    await searchFor(page, 'vaigai')
    await expect(page.locator('.search-hits')).toContainText('Radha grew up near the Vaigai river')

    await searchFor(page, 'kumbakonam')
    const hit = page.locator('.search-hits li', { hasText: 'Ration card' })
    await expect(hit).toContainText('In a file')
    await hit.getByRole('link', { name: 'Shankar' }).click()
    await expect(page.locator('.page-title')).toHaveText('Shankar')
  })

  test('ignores single characters', async ({ page }) => {
    await searchFor(page, 'a')
    await expect(page.getByRole('heading', { name: /People/ })).toHaveCount(0)
  })
})
