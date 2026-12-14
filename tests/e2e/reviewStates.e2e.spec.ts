import { expect, test } from '@playwright/test'
import { getPayload, type Payload } from 'payload'

import { ChangedSinceReview, pendingChanges, publishChangeSet, rejectChangeSet, rejectDraft, saveDraft } from '../../src/lib/moderation'
import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types'

// No browser: the review queue's publish and reject (REVIEW in
// src/lib/moderation.ts) against the local dev database.

const NAME = 'Reviewstate'
let payload: Payload
let member: User

const person = async () => (await payload.find({ collection: 'people', where: { givenName: { equals: NAME } }, depth: 0 })).docs[0]
const latest = async (id: number) =>
  (await payload.findVersions({ collection: 'people', where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] }, depth: 0 })).docs[0]

async function cleanUp() {
  const p = await person()
  if (!p) return
  await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { equals: p.id } }, { child: { equals: p.id } }] } })
  await payload.delete({ collection: 'people', id: p.id })
}

test.describe('Review queue states', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    member = (await payload.find({ collection: 'users', where: { email: { equals: 'member@family.local' } } })).docs[0]
    await cleanUp()
    await payload.create({ collection: 'people', data: { givenName: NAME, occupation: 'Farmer', _status: 'published' } as never, depth: 0 })
  })
  test.afterAll(cleanUp)

  test('a change set that fails part-way leaves nothing of it published, and stays waiting', async () => {
    const p = await person()
    const set = `review-test-${Date.now()}`
    await saveDraft(payload, 'people', member, { occupation: 'Weaver' }, p.id, set)
    // Drafts aren't validated: this link (someone their own parent) is refused only when published.
    await saveDraft(payload, 'parent-links', member, { parent: p.id, child: p.id, kind: 'biological' }, undefined, set)

    await expect(publishChangeSet(payload, set)).rejects.toThrow()
    expect((await person()).occupation).toBe('Farmer')
    const waiting = await latest(p.id)
    expect(waiting.version).toMatchObject({ _status: 'draft', occupation: 'Weaver' })
    expect((await pendingChanges(payload)).filter((c) => c.changeSet === set)).toHaveLength(2)

    await rejectChangeSet(payload, set)
    expect((await person()).occupation).toBe('Farmer')
  })

  test('a reject is refused if the change was edited after the admin looked', async () => {
    const p = await person()
    await saveDraft(payload, 'people', member, { occupation: 'Potter' }, p.id)
    const seen = String((await latest(p.id)).updatedAt)
    await saveDraft(payload, 'people', member, { occupation: 'Potter and poet' }, p.id)
    await expect(rejectDraft(payload, 'people', String(p.id), seen)).rejects.toBeInstanceOf(ChangedSinceReview)
    expect((await latest(p.id)).version).toMatchObject({ _status: 'draft', occupation: 'Potter and poet' })
    await rejectDraft(payload, 'people', String(p.id), String((await latest(p.id)).updatedAt))
    expect((await latest(p.id)).version).toMatchObject({ _status: 'published', occupation: 'Farmer' })
  })
})
