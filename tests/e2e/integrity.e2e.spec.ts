import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload } from 'payload'

import { ChangedSinceReview, pendingChanges, publishDraft, rejectDraft, saveDraft } from '../../src/lib/moderation.js'
import { recentChanges } from '../../src/lib/mainPage.js'
import messages from '../../src/messages/en/index.js'
import config from '../../src/payload.config.js'
import { BASE, MEMBER, signedIn } from '../helpers/session'

// Regression tests from a review of the moderation and account rules.
// Needs the dev seed (`pnpm seed`).

const admin = async () => {
  const payload = await getPayload({ config })
  const found = await payload.find({ collection: 'users', where: { email: { equals: 'admin@family.local' } }, limit: 1 })
  return { payload, arjun: found.docs[0] }
}

test.describe('Integrity rules', () => {
  test('an account nobody invited or vouched for isn’t created, whatever it asks for', async () => {
    const payload = await getPayload({ config })
    const email = `stranger-${Date.now()}@example.com`
    // What Payload's open first-register endpoint does: create without a signed-in admin.
    await expect(
      payload.create({
        collection: 'users',
        data: { email, password: 'x-long-password', role: 'admin', status: 'active' },
        overrideAccess: true,
      }),
    ).rejects.toThrow()
    const found = await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1 })
    try {
      expect(found.docs).toEqual([])
    } finally {
      for (const user of found.docs) await payload.delete({ collection: 'users', id: user.id })
    }
  })

  test("members can't see or overwrite someone else's pending edit", async ({ browser }) => {
    const { payload, arjun } = await admin()
    const shankar = (await payload.find({ collection: 'people', where: { givenName: { equals: 'Shankar' } }, limit: 1 })).docs[0]
    await saveDraft(payload, 'people', arjun, { phone: 'PENDING-SECRET-555' }, shankar.id)
    try {
      const priya = await signedIn(browser, MEMBER)
      await priya.goto(`${BASE}/p/${shankar.slug}/details`)
      await expect(priya.getByText(/change to this page is waiting for an admin/)).toBeVisible()
      expect(await priya.content()).not.toContain('PENDING-SECRET-555')
      await expect(priya.getByRole('button', { name: 'Send for review' })).toHaveCount(0)
    } finally {
      await rejectDraft(payload, 'people', String(shankar.id))
    }
  })

  test('rejecting an edit puts the page back without looking like a new edit', async () => {
    const { payload, arjun } = await admin()
    const person = await payload.create({
      collection: 'people',
      data: { givenName: 'E2E-rejected', gender: 'male', changeSet: 'import:e2e-test', _status: 'published' },
      overrideAccess: true,
    })
    try {
      await saveDraft(payload, 'people', arjun, { occupation: 'Rejected change' }, person.id)
      await rejectDraft(payload, 'people', String(person.id))
      // The record keeps the import it came from, so undoing that import still finds it.
      const live = await payload.findByID({ collection: 'people', id: person.id })
      expect(live).toMatchObject({ _status: 'published', changeSet: 'import:e2e-test' })
      expect(live.occupation ?? null).toBeNull()
      const changes = await recentChanges(payload, createTranslator({ locale: 'en', messages, namespace: 'lib' }), 50)
      expect(changes.filter((c) => c.what.includes('E2E-rejected'))).toHaveLength(1) // added, not "updated"
    } finally {
      await payload.delete({ collection: 'people', id: person.id, overrideAccess: true })
    }
  })

  test('a person with memories about them can’t be deleted', async () => {
    const payload = await getPayload({ config })
    const person = await payload.create({
      collection: 'people',
      data: { givenName: 'E2E-integrity', gender: 'male', _status: 'published' },
      overrideAccess: true,
    })
    const entry = await payload.create({
      collection: 'entries',
      data: { type: 'memory', title: 'E2E integrity memory', body: 'A test memory.', subjects: [person.id], _status: 'published' },
      overrideAccess: true,
    })
    try {
      await expect(payload.delete({ collection: 'people', id: person.id, overrideAccess: true })).rejects.toThrow(
        /memories or news/,
      )
    } finally {
      await payload.delete({ collection: 'entries', id: entry.id, overrideAccess: true })
      await payload.delete({ collection: 'people', id: person.id, overrideAccess: true })
    }
  })

  test('approving publishes only what the admin saw', async () => {
    const { payload, arjun } = await admin()
    const person = await payload.create({
      collection: 'people',
      data: { givenName: 'E2E-reviewed', gender: 'female', _status: 'published' },
      overrideAccess: true,
    })
    try {
      await saveDraft(payload, 'people', arjun, { occupation: 'Seen by the admin' }, person.id)
      // What the review queue showed the admin.
      const seen = (await pendingChanges(payload)).find((c) => c.id === String(person.id))!.updatedAt
      // Someone edits again before the admin clicks Publish.
      await new Promise((r) => setTimeout(r, 20))
      await saveDraft(payload, 'people', arjun, { occupation: 'Not seen by anyone' }, person.id)

      await expect(publishDraft(payload, 'people', String(person.id), seen)).rejects.toBeInstanceOf(ChangedSinceReview)
      const live = await payload.findByID({ collection: 'people', id: person.id })
      expect(live.occupation ?? null).toBeNull()
    } finally {
      await payload.delete({ collection: 'people', id: person.id, overrideAccess: true })
    }
  })
})
