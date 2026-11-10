import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { changeSetWriter, heldForReview, publishesNow, saveChange } from '@/lib/moderation'
import type { User } from '@/payload-types'

const admin = { id: 1, role: 'admin', name: 'Admin' } as User
const coAdmin = { id: 3, role: 'admin', name: 'Lakshmi' } as User
const member = { id: 2, role: 'member', name: 'Priya' } as User

/** The latest version of the record, as findVersions returns it; none means nothing is waiting. */
type Latest = { _status: 'draft' | 'published'; submittedBy?: User; changeSet?: string | null } | undefined

function fakePayload(latest?: Latest) {
  let next = 100
  return {
    findVersions: vi.fn(async () => ({ docs: latest ? [{ version: latest }] : [] })),
    create: vi.fn(async () => ({ id: next++ })),
    update: vi.fn(async ({ id }: { id: number }) => ({ id })),
    delete: vi.fn(async () => ({})),
    logger: { error: vi.fn() },
  } as unknown as Payload & {
    create: ReturnType<typeof vi.fn>
    update: ReturnType<typeof vi.fn>
    delete: ReturnType<typeof vi.fn>
  }
}

describe('who publishes straight away', () => {
  it('is admins, unless they ask for review; never members', () => {
    expect(publishesNow(admin, false)).toBe(true)
    expect(publishesNow(admin, true)).toBe(false)
    expect(publishesNow(member, false)).toBe(false)
  })
})

describe('an admin’s edit with a change already waiting', () => {
  it('goes ahead when nothing is waiting', async () => {
    expect(await heldForReview(fakePayload({ _status: 'published' }), 'people', 5, admin)).toBeUndefined()
    expect(await heldForReview(fakePayload(), 'people', 5, admin)).toBeUndefined()
    expect(await heldForReview(fakePayload(), 'people', undefined, admin)).toBeUndefined()
  })

  it('is held while a member’s or another admin’s change is waiting', async () => {
    expect(await heldForReview(fakePayload({ _status: 'draft', submittedBy: member }), 'people', 5, admin)).toEqual({
      name: 'Priya',
    })
    expect(await heldForReview(fakePayload({ _status: 'draft', submittedBy: coAdmin }), 'articles', 5, admin)).toEqual({
      name: 'Lakshmi',
    })
  })

  it('goes ahead over the admin’s own draft, unless that draft is part of a change set', async () => {
    expect(await heldForReview(fakePayload({ _status: 'draft', submittedBy: admin }), 'people', 5, admin)).toBeUndefined()
    expect(
      await heldForReview(fakePayload({ _status: 'draft', submittedBy: admin, changeSet: 'import-1' }), 'people', 5, admin),
    ).toEqual({ name: 'Admin' })
  })
})

describe('saving a change from the wiki’s forms', () => {
  const data = { givenName: 'Ravi' }

  it('keeps a member’s change a draft, exactly as before', async () => {
    const payload = fakePayload()
    expect(await saveChange(payload, 'people', member, data, { id: 5 })).toBe('draft')
    expect(payload.update.mock.calls[0][0]).toMatchObject({
      id: 5,
      draft: true,
      user: member,
      data: { givenName: 'Ravi', _status: 'draft', changeSet: null },
    })
    // Asking for review changes nothing for a member, and nor does a waiting change.
    const waiting = fakePayload({ _status: 'draft', submittedBy: admin })
    expect(await saveChange(waiting, 'people', member, data, { id: 5, review: true })).toBe('draft')
    expect(waiting.update.mock.calls[0][0]).toMatchObject({ draft: true })
  })

  it('publishes an admin’s change, credited to them', async () => {
    const payload = fakePayload({ _status: 'published', submittedBy: member })
    expect(await saveChange(payload, 'people', admin, data, { id: 5 })).toBe('published')
    const args = payload.update.mock.calls[0][0]
    expect(args).toMatchObject({ id: 5, data: { givenName: 'Ravi', _status: 'published', submittedBy: 1 } })
    expect(args).not.toHaveProperty('draft')
  })

  it('creates an admin’s new record live', async () => {
    const payload = fakePayload()
    expect(await saveChange(payload, 'entries', admin, { body: 'Hi' })).toBe('published')
    expect(payload.create.mock.calls[0][0]).toMatchObject({ data: { _status: 'published', submittedBy: 1 } })
  })

  it('sends an admin’s change to the review queue when they ask', async () => {
    const payload = fakePayload({ _status: 'published' })
    expect(await saveChange(payload, 'people', admin, data, { id: 5, review: true })).toBe('review')
    expect(payload.update.mock.calls[0][0]).toMatchObject({ draft: true, data: { _status: 'draft' } })
  })

  it('holds an admin’s edit as a draft when a member’s change is waiting, rather than publishing it', async () => {
    const payload = fakePayload({ _status: 'draft', submittedBy: member })
    expect(await saveChange(payload, 'people', admin, data, { id: 5 })).toBe('held')
    expect(payload.update).toHaveBeenCalledTimes(1)
    expect(payload.update.mock.calls[0][0]).toMatchObject({ draft: true, data: { _status: 'draft' } })
  })
})

describe('a change set written together', () => {
  it('saves drafts in one change set for a member, as before', async () => {
    const payload = fakePayload()
    const writer = changeSetWriter(payload, member, { live: false, changeSet: 'set-1' })
    await writer.run(async () => {
      await writer.save('people', { givenName: 'Kavya' })
      await writer.save('parent-links', { parent: 1, child: 100 })
    })
    expect(payload.create.mock.calls.map(([args]) => args)).toMatchObject([
      { collection: 'people', draft: true, data: { _status: 'draft', changeSet: 'set-1' } },
      { collection: 'parent-links', draft: true, data: { _status: 'draft', changeSet: 'set-1' } },
    ])
  })

  it('publishes every record for an admin, credited to them, in one change set', async () => {
    const payload = fakePayload()
    const writer = changeSetWriter(payload, admin, { live: true, changeSet: 'set-2' })
    await writer.run(async () => {
      const person = await writer.save('people', { givenName: 'Kavya' })
      await writer.save('parent-links', { parent: 1, child: person })
    })
    expect(payload.create.mock.calls.map(([args]) => args)).toMatchObject([
      { collection: 'people', data: { _status: 'published', changeSet: 'set-2', submittedBy: 1 } },
      { collection: 'parent-links', data: { _status: 'published', changeSet: 'set-2', submittedBy: 1, child: 100 } },
    ])
    expect(payload.delete).not.toHaveBeenCalled()
  })

  it('takes back what went live if a later save is refused, links before people', async () => {
    const payload = fakePayload()
    const writer = changeSetWriter(payload, admin, { live: true, changeSet: 'set-3' })
    const refused = new Error('This would make someone their own ancestor.')
    await expect(
      writer.run(async () => {
        const person = await writer.save('people', { givenName: 'Kavya' })
        await writer.save('parent-links', { parent: 1, child: person })
        payload.create.mockRejectedValueOnce(refused)
        await writer.save('parent-links', { parent: person, child: 1 })
      }),
    ).rejects.toBe(refused)
    expect(payload.delete.mock.calls.map(([args]) => args)).toMatchObject([
      { collection: 'parent-links', id: 101 },
      { collection: 'people', id: 100 },
    ])
  })

  it('leaves a member’s drafts alone if a save fails, as before', async () => {
    const payload = fakePayload()
    const writer = changeSetWriter(payload, member, { live: false, changeSet: 'set-4' })
    await expect(
      writer.run(async () => {
        await writer.save('people', { givenName: 'Kavya' })
        throw new Error('later step failed')
      }),
    ).rejects.toThrow('later step failed')
    expect(payload.delete).not.toHaveBeenCalled()
  })
})
