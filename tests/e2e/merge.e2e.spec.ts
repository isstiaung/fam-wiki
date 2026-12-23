import { expect, test } from '@playwright/test'
import { getPayload, type Payload } from 'payload'

import { MERGE_KEY } from '../../src/lib/merge/apply.js'
import config from '../../src/payload.config.js'
import type { Person } from '../../src/payload-types.js'
import { ADMIN, BASE, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Kumar is Venkatesan's son and has an
// article; the copy below is the kind of duplicate an import leaves behind.

const TEST_FAMILY = 'E2E-merge'
const ACCOUNT = 'e2e-merge@family.local'
const published = { _status: 'published' as const }

const paragraph = (text: string) => ({
  root: {
    type: 'root',
    version: 1,
    direction: 'ltr',
    format: '',
    indent: 0,
    children: [{ type: 'paragraph', version: 1, children: [{ type: 'text', version: 1, text, format: 0, detail: 0, mode: 'normal', style: '' }] }],
  },
})

/** The seed's Kumar (the copies below have no occupation). */
async function seededKumar(payload: Payload) {
  const { docs } = await payload.find({
    collection: 'people',
    where: { and: [{ givenName: { equals: 'Kumar' } }, { occupation: { equals: 'Civil engineer' } }] },
    limit: 1,
    depth: 0,
  })
  return docs[0] as Person
}

/** What the test changes on Kumar, so it can be put back whatever happens. */
let kumarBefore: Pick<Person, 'birth' | 'nicknames' | 'familyName' | 'displayName'> | undefined
let articleBefore: unknown

async function cleanUp() {
  const payload = await getPayload({ config })
  const kumar = await seededKumar(payload)
  // Never Kumar himself, even if a failed run left him with the copy's family name.
  const copies = await payload.find({
    collection: 'people',
    where: { and: [{ familyName: { equals: TEST_FAMILY } }, { id: { not_equals: kumar?.id ?? 0 } }] },
    depth: 0,
    pagination: false,
  })
  const ids = copies.docs.map((p) => p.id)
  if (ids.length) {
    await payload.delete({ collection: 'users', where: { email: { equals: ACCOUNT } } })
    await payload.delete({ collection: 'discussion-messages', where: { person: { in: ids } } })
    await payload.delete({ collection: 'articles', where: { person: { in: ids } } })
    await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { in: ids } }, { child: { in: ids } }] } })
  }
  await payload.delete({ collection: 'users', where: { email: { equals: ACCOUNT } } })
  await payload.delete({ collection: 'discussion-messages', where: { body: { like: TEST_FAMILY } } })
  await payload.delete({ collection: 'entries', where: { body: { like: TEST_FAMILY } } })
  if (ids.length) await payload.delete({ collection: 'people', where: { id: { in: ids } } })

  // Merge records of this test, and Kumar as he was.
  const logs = await payload.find({ collection: 'payload-kv', where: { key: { like: MERGE_KEY } }, pagination: false })
  for (const log of logs.docs) {
    if (JSON.stringify(log.data).includes(TEST_FAMILY)) await payload.kv.delete(log.key)
  }
  if (kumar && kumarBefore) {
    await payload.update({ collection: 'people', id: kumar.id, data: { ...kumarBefore, ...published } })
    const article = (await payload.find({ collection: 'articles', where: { person: { equals: kumar.id } }, limit: 1 })).docs[0]
    if (article && articleBefore) await payload.update({ collection: 'articles', id: article.id, data: { body: articleBefore as never, ...published } })
  }
}

test.describe('Merging two people', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    const kumar = await seededKumar(payload)
    kumarBefore = {
      birth: kumar.birth,
      nicknames: (kumar.nicknames ?? []).map(({ name }) => ({ name })),
      familyName: kumar.familyName ?? null,
      displayName: kumar.displayName,
    }
    articleBefore = (await payload.find({ collection: 'articles', where: { person: { equals: kumar.id } }, limit: 1 })).docs[0]?.body
    await cleanUp()
  })
  test.afterAll(cleanUp)

  test('an admin merges a duplicate from What’s missing, and can undo it', async ({ browser }) => {
    test.setTimeout(180_000)
    const payload = await getPayload({ config })
    const kumar = await seededKumar(payload)
    const thatha = (await payload.find({ collection: 'people', where: { givenName: { equals: 'Venkatesan' } }, limit: 1 })).docs[0]

    // The copy: a more exact birth date and a nickname, Venkatesan's son
    // again, with a child of his own, a memory, a photo tag, an article, a
    // message on his page and an account.
    const copy = await payload.create({
      collection: 'people',
      data: {
        givenName: 'Kumar',
        familyName: TEST_FAMILY,
        gender: 'male',
        birth: { value: '1958-04-12', precision: 'day' },
        nicknames: [{ name: 'Kumar anna' }],
        // The copy came from a sheet; the seed's Kumar was made by hand.
        importSource: `${TEST_FAMILY} sheet`,
        importKey: 'kumar',
        importedValues: { givenName: 'Kumar', familyName: TEST_FAMILY },
        ...published,
      },
    })
    const child = await payload.create({
      collection: 'people',
      data: { givenName: 'Chinnu', familyName: TEST_FAMILY, gender: 'female', ...published },
    })
    await payload.create({ collection: 'parent-links', data: { parent: thatha.id, child: copy.id, kind: 'biological', ...published } })
    const childLink = await payload.create({ collection: 'parent-links', data: { parent: copy.id, child: child.id, kind: 'biological', ...published } })
    const memory = await payload.create({
      collection: 'entries',
      data: { type: 'memory', title: 'Bridge opening', body: `${TEST_FAMILY} memory of the bridge`, subjects: [copy.id], ...published },
    })
    const photo = await payload.create({
      collection: 'entries',
      data: { type: 'photo', body: `${TEST_FAMILY} photo at the bridge`, subjects: [copy.id, child.id], ...published },
    })
    await payload.create({ collection: 'articles', data: { person: copy.id, body: paragraph('He also kept bees.') as never, ...published } })
    const admin = (await payload.find({ collection: 'users', where: { email: { equals: ADMIN.email } }, limit: 1 })).docs[0]
    await payload.create({ collection: 'discussion-messages', data: { person: copy.id, author: admin.id, body: `${TEST_FAMILY} hello` } })
    const account = await payload.create({
      collection: 'users',
      data: { email: ACCOUNT, name: 'Merge test', role: 'member', status: 'active', password: 'unused', person: copy.id },
      context: { trustedSetup: true },
    })

    // What's missing flags the copy and links to the comparison.
    const page = await signedIn(browser, ADMIN)
    await page.goto(`${BASE}/missing?kind=duplicate`)
    const row = page.locator('#duplicate li').filter({ hasText: `Kumar ${TEST_FAMILY}` })
    await expect(row).toBeVisible()
    await row.getByRole('link', { name: 'Compare and merge' }).click()
    await expect(page).toHaveURL(/\/people\/merge\?a=\d+&b=\d+$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge two people')

    // The older record stays; the copy's exact birth date is suggested.
    await expect(page.locator('.merge-person.stays')).toContainText('Kumar')
    await expect(page.locator('.merge-person.goes')).toContainText(`Kumar ${TEST_FAMILY}`)
    const born = page.locator('.merge-row').filter({ hasText: 'Born' })
    await expect(born.getByRole('radio', { name: /12 Apr 1958/ })).toBeChecked()
    await expect(page.locator('.merge-row').filter({ hasText: 'Nicknames' })).toContainText('Kumar anna')
    await expect(page.getByText('1 parent or child link moves to Kumar.')).toBeVisible()
    await expect(page.getByText('1 link is already recorded for Kumar')).toBeVisible()
    await expect(page.getByText('2 memories, news posts and photo tags move.')).toBeVisible()
    await expect(page.getByRole('radio', { name: /add Kumar E2E-merge’s after it/ })).toBeChecked()
    // The copy's family name is suggested (it's filled in); the admin keeps Kumar's name as it is.
    const family = page.locator('.merge-row').filter({ hasText: 'Family name' })
    await expect(family.locator('input[value="removed"]')).toBeChecked()
    await family.locator('input[value="kept"]').check()
    await page.locator('.merge-row').filter({ hasText: 'Display name' }).locator('input[value="kept"]').check()

    await page.getByRole('button', { name: `Merge Kumar ${TEST_FAMILY} into Kumar` }).click()
    // A few dozen writes, one at a time: slow on local D1.
    await expect(page).toHaveURL(/\/people\/merge\/[0-9a-f-]{36}$/, { timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Merged Kumar ${TEST_FAMILY} into Kumar`)
    const recordUrl = page.url()

    // Everything points at Kumar now, and the copy is gone.
    await expect(payload.findByID({ collection: 'people', id: copy.id, depth: 0 })).rejects.toThrow()
    expect((await payload.findByID({ collection: 'entries', id: memory.id, depth: 0 })).subjects).toEqual([kumar.id])
    expect((await payload.findByID({ collection: 'entries', id: photo.id, depth: 0 })).subjects).toEqual([kumar.id, child.id])
    expect((await payload.findByID({ collection: 'parent-links', id: childLink.id, depth: 0 })).parent).toBe(kumar.id)
    expect((await payload.findByID({ collection: 'users', id: account.id, depth: 0 })).person).toBe(kumar.id)
    const thathaLinks = await payload.count({ collection: 'parent-links', where: { and: [{ parent: { equals: thatha.id } }, { child: { equals: kumar.id } }] } })
    expect(thathaLinks.totalDocs).toBe(1)
    const messages = await payload.find({ collection: 'discussion-messages', where: { body: { like: TEST_FAMILY } }, depth: 0 })
    expect(messages.docs.map((m) => m.person)).toEqual([kumar.id])
    const merged = await payload.findByID({ collection: 'people', id: kumar.id, depth: 0 })
    expect(merged.birth).toMatchObject({ value: '1958-04-12', precision: 'day' })
    expect(merged.nicknames?.map((n) => n.name)).toContain('Kumar anna')
    expect(merged.familyName ?? null).toBeNull()
    expect(merged.displayName).toBe('Kumar')
    // Kumar is now who the sheet's row means, so importing it again updates him instead of adding the copy back.
    expect(merged).toMatchObject({ importSource: `${TEST_FAMILY} sheet`, importKey: 'kumar', importedValues: { givenName: 'Kumar', familyName: TEST_FAMILY } })
    // The merge's own marker stays on its versions, never on the record.
    expect(merged.changeSet ?? null).toBe(kumar.changeSet ?? null)
    const article = (await payload.find({ collection: 'articles', where: { person: { equals: kumar.id } }, depth: 0 })).docs
    expect(article).toHaveLength(1)
    expect(article[0].searchText).toContain('He also kept bees.')
    expect(article[0].searchText).toContain('civil engineer')

    // Nothing is left pointing at nobody.
    const orphans = await Promise.all([
      payload.count({ collection: 'parent-links', where: { or: [{ parent: { exists: false } }, { child: { exists: false } }] } }),
      payload.count({ collection: 'partnerships', where: { or: [{ personA: { exists: false } }, { personB: { exists: false } }] } }),
      payload.count({ collection: 'articles', where: { person: { exists: false } } }),
      payload.count({ collection: 'discussion-messages', where: { person: { exists: false } } }),
    ])
    expect(orphans.map((o) => o.totalDocs)).toEqual([0, 0, 0, 0])

    // The warning is gone, the merge is in Recent changes, and old links lead to Kumar.
    await page.goto(`${BASE}/missing?kind=duplicate`)
    await expect(page.locator('.main')).not.toContainText(TEST_FAMILY)
    await page.goto(`${BASE}/recent`)
    await expect(page.getByRole('link', { name: `Merged Kumar ${TEST_FAMILY} into Kumar` })).toBeVisible()
    await page.goto(`${BASE}/p/${copy.slug}`)
    await expect(page).toHaveURL(`${BASE}/p/${kumar.slug}`)
    await page.goto(`${BASE}/p/${kumar.slug}/history`)
    await expect(page.getByText(`Kumar ${TEST_FAMILY} was merged into this page`)).toBeVisible()

    // Undo brings the copy back with what was theirs, and Kumar's details back.
    await page.goto(recordUrl)
    await page.getByRole('button', { name: 'Undo this merge' }).click()
    await expect(page.locator('.notice')).toContainText(`Kumar ${TEST_FAMILY} is back`, { timeout: 60_000 })
    const back = (await payload.find({ collection: 'people', where: { familyName: { equals: TEST_FAMILY }, givenName: { equals: 'Kumar' } }, depth: 0 })).docs[0]
    expect(back.slug).toBe(copy.slug)
    expect((await payload.findByID({ collection: 'entries', id: memory.id, depth: 0 })).subjects).toEqual([back.id])
    expect((await payload.findByID({ collection: 'parent-links', id: childLink.id, depth: 0 })).parent).toBe(back.id)
    expect((await payload.findByID({ collection: 'users', id: account.id, depth: 0 })).person).toBe(back.id)
    const restored = await payload.findByID({ collection: 'people', id: kumar.id, depth: 0 })
    expect(restored.birth).toMatchObject({ value: '1958', precision: 'year' })
    // The sheet's row means the copy again.
    expect(restored.importSource ?? null).toBeNull()
    expect(restored.importKey ?? null).toBeNull()
    expect(back).toMatchObject({ importSource: `${TEST_FAMILY} sheet`, importKey: 'kumar' })
    // Saved on top of a version the merge marked: the marker isn't copied onto him.
    expect(restored.changeSet ?? null).toBe(kumar.changeSet ?? null)
    const articles = await payload.find({ collection: 'articles', where: { person: { in: [kumar.id, back.id] } }, depth: 0 })
    expect(articles.docs.map((a) => (a.searchText ?? '').includes('kept bees')).sort()).toEqual([false, true])
  })

  test('members can’t open the merge pages', async ({ browser }) => {
    const page = await signedIn(browser, { email: 'member@family.local', password: 'member' })
    const response = await page.goto(`${BASE}/people/merge`)
    expect(response?.status()).toBe(404)
  })

  test('adding someone from a red link says when the name is already here', async ({ browser }) => {
    const page = await signedIn(browser, { email: 'member@family.local', password: 'member' })
    await page.goto(`${BASE}/people/new?name=Laxmi`)
    const notice = page.locator('.lookalikes')
    await expect(notice).toContainText('Someone called Laxmi may already be here')
    await expect(notice.getByRole('link', { name: 'Lakshmi' })).toBeVisible()
    await page.goto(`${BASE}/people/new?name=Zubeida`)
    await expect(page.locator('.lookalikes')).toHaveCount(0)
  })
})
