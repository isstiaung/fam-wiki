import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { publishDraft, saveDraft, savePublished } from '../../src/lib/moderation'
import { applyTelling, loadSnapshot, undoTelling, type Applied } from '../../src/lib/tell/apply'
import { fixtureProposal } from '../../src/lib/tell/fixture'
import { initialDecisions, planTelling } from '../../src/lib/tell/review'
import messages from '../../src/messages/en'
import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types'

// No browser: against the local dev database with the dev seed. A record
// remembers what created it (`origin`) even after it has been edited, so
// undoing a Tell the wiki submission still finds everything it added.

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
let payload: Payload
let admin: User
let member: User

const byName = async (givenName: string) =>
  (await payload.find({ collection: 'people', where: { givenName: { equals: givenName } }, depth: 0 })).docs

async function cleanUp() {
  for (const p of [...(await byName('Selvi')), ...(await byName('Nila'))]) {
    await payload.delete({ collection: 'entries', where: { subjects: { in: [p.id] } } })
    await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { equals: p.id } }, { child: { equals: p.id } }] } })
    await payload.delete({ collection: 'partnerships', where: { or: [{ personA: { equals: p.id } }, { personB: { equals: p.id } }] } })
    await payload.delete({ collection: 'people', id: p.id })
  }
}

async function applySample(): Promise<Applied> {
  const family = await loadSnapshot(payload)
  const ids = new Map(family.people.map((p) => [p.givenName, p.id]))
  const proposal = fixtureProposal((name) => ids.get(name) ?? null)
  const plan = planTelling(proposal, initialDecisions(proposal, family), family, t)
  expect(plan.errors).toEqual([])
  return applyTelling(payload, plan, admin, t)
}

test.describe('Where a record came from', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    const users = (await payload.find({ collection: 'users', where: { email: { in: ['admin@family.local', 'member@family.local'] } } })).docs
    admin = users.find((u) => u.role === 'admin')!
    member = users.find((u) => u.role === 'member')!
    await cleanUp()
  })

  test.afterAll(cleanUp)

  test('undoing a submission removes the people it added, even after an admin edited one', async () => {
    const applied = await applySample()
    const [nila] = await byName('Nila')
    expect(nila).toMatchObject({ changeSet: applied.changeSet, origin: applied.changeSet })

    // An admin's edit from the wiki's forms: a new change set (none), the same origin.
    await savePublished(payload, 'people', admin, { occupation: 'Teacher' }, nila.id)
    const edited = await payload.findByID({ collection: 'people', id: nila.id, depth: 0 })
    expect(edited).toMatchObject({ occupation: 'Teacher', changeSet: null, origin: applied.changeSet })

    await undoTelling(payload, { status: 'applied', applied: applied as never }, t)
    expect(await byName('Nila')).toHaveLength(0)
    expect(await byName('Selvi')).toHaveLength(0)
  })

  test('and after a member’s edit to one was approved', async () => {
    const applied = await applySample()
    const [selvi] = await byName('Selvi')
    await saveDraft(payload, 'people', member, { occupation: 'Weaver' }, selvi.id)
    await publishDraft(payload, 'people', String(selvi.id))
    expect(await payload.findByID({ collection: 'people', id: selvi.id, depth: 0 })).toMatchObject({
      occupation: 'Weaver',
      origin: applied.changeSet,
    })

    await undoTelling(payload, { status: 'applied', applied: applied as never }, t)
    expect(await byName('Selvi')).toHaveLength(0)
    expect(await byName('Nila')).toHaveLength(0)
  })

  test('an origin can’t be changed once set', async () => {
    const applied = await applySample()
    const [nila] = await byName('Nila')
    await payload.update({ collection: 'people', id: nila.id, data: { origin: 'tell-someone-else', _status: 'published' } as never, depth: 0 })
    expect((await payload.findByID({ collection: 'people', id: nila.id, depth: 0 })).origin).toBe(applied.changeSet)
    await undoTelling(payload, { status: 'applied', applied: applied as never }, t)
  })
})
