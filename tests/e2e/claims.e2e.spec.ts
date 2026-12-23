import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { decideClaim, pendingClaims } from '../../src/lib/moderation'
import messages from '../../src/messages/en'
import config from '../../src/payload.config.js'

// No browser: "this is me" claims (CLAIM in src/lib/accounts.ts) against the
// local dev database. Only active accounts' claims are reviewed, and one
// person is linked to one account even when two approvals race.

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
const EMAILS = ['claim-a@example.com', 'claim-b@example.com', 'claim-pending@example.com']
let payload: Payload
let personId: number

const account = (email: string, status: 'active' | 'pending') =>
  payload.create({
    collection: 'users',
    data: { email, status, role: 'member', password: 'x'.repeat(20), requestedPerson: personId },
    overrideAccess: true,
    context: { trustedSetup: true },
  })

async function cleanUp() {
  await payload.delete({ collection: 'users', where: { email: { in: EMAILS } }, overrideAccess: true })
  await payload.delete({ collection: 'people', where: { givenName: { equals: 'Claimtest' } }, overrideAccess: true })
}

test.describe('This is me claims', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    await cleanUp()
    personId = (await payload.create({ collection: 'people', data: { givenName: 'Claimtest', _status: 'published' } as never, depth: 0 })).id
  })
  test.afterAll(cleanUp)

  test('a pending account’s claim isn’t offered for review, and can’t be approved', async () => {
    const pending = await account(EMAILS[2], 'pending')
    expect((await pendingClaims(payload)).map((c) => c.userId)).not.toContain(String(pending.id))
    await expect(decideClaim(payload, String(pending.id), true, t)).rejects.toThrow()
    expect((await payload.findByID({ collection: 'users', id: pending.id, depth: 0, overrideAccess: true })).person).toBeFalsy()
  })

  test('two approvals of claims to the same person at once link only one account', async () => {
    const [a, b] = [await account(EMAILS[0], 'active'), await account(EMAILS[1], 'active')]
    const results = await Promise.allSettled([decideClaim(payload, String(a.id), true, t), decideClaim(payload, String(b.id), true, t)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const linked = await payload.count({ collection: 'users', where: { person: { equals: personId } }, overrideAccess: true })
    expect(linked.totalDocs).toBe(1)
  })
})
