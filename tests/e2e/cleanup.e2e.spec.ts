import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`).

const photo = fileURLToPath(new URL('../fixtures/photo.png', import.meta.url))
const twoDaysAgo = () => new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()

async function oldUpload(name: string) {
  const payload = await getPayload({ config })
  const data = await readFile(photo)
  const doc = await payload.create({
    collection: 'media',
    data: {},
    file: { data, mimetype: 'image/png', name, size: data.length },
    overrideAccess: true,
  })
  // As if it had been shared in two days ago and never filed.
  await payload.update({ collection: 'media', id: doc.id, data: { createdAt: twoDaysAgo() }, overrideAccess: true })
  return doc.id
}

test.describe('Nightly cleanup of unfiled uploads', () => {
  let personId: number | undefined
  const leftover: number[] = []

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    if (personId) await payload.delete({ collection: 'people', id: personId, overrideAccess: true }).catch(() => {})
    for (const id of leftover) await payload.delete({ collection: 'media', id, overrideAccess: true }).catch(() => {})
  })

  test('removes old unused files but keeps photos waiting for review', async ({ browser }) => {
    const payload = await getPayload({ config })
    const unused = await oldUpload('e2e-cleanup-unused.png')
    const pending = await oldUpload('e2e-cleanup-pending.png')
    leftover.push(unused, pending)

    // A photo proposed in "Edit details" lives only in the person's draft version.
    const person = await payload.create({
      collection: 'people',
      data: { givenName: 'E2E-cleanup', gender: 'female', _status: 'published' },
      overrideAccess: true,
    })
    personId = person.id
    await payload.update({ collection: 'people', id: person.id, data: { photo: pending }, draft: true, overrideAccess: true })

    // Members can't run it.
    const member = await signedIn(browser, MEMBER)
    expect((await member.request.post(`${BASE}/cron/cleanup`)).status()).toBe(403)

    const admin = await signedIn(browser, ADMIN)
    const response: { removed: number } = await admin.evaluate(() =>
      fetch('/cron/cleanup', { method: 'POST' }).then((r) => r.json()),
    )
    expect(response.removed).toBeGreaterThanOrEqual(1)

    const exists = async (id: number) =>
      (await payload.count({ collection: 'media', where: { id: { equals: id } }, overrideAccess: true })).totalDocs > 0
    expect(await exists(unused)).toBe(false)
    expect(await exists(pending)).toBe(true)
  })
})
