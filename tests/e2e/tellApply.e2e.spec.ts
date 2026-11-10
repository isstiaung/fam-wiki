import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { applyTelling, loadSnapshot, undoTelling, type Applied } from '../../src/lib/tell/apply'
import { fixtureProposal } from '../../src/lib/tell/fixture'
import { initialDecisions, planTelling } from '../../src/lib/tell/review'
import messages from '../../src/messages/en'
import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types'

// No browser: against the local dev database with the dev seed, applies the
// sample proposal (plus an article paragraph and a nickname), then undoes it.

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
let payload: Payload
let admin: User

const byName = async (givenName: string) =>
  (await payload.find({ collection: 'people', where: { givenName: { equals: givenName } }, depth: 0 })).docs

test.describe('Tell the wiki apply and undo', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    admin = (await payload.find({ collection: 'users', where: { email: { equals: 'admin@family.local' } } })).docs[0]
  })

  test.afterAll(async () => {
    for (const p of [...(await byName('Selvi')), ...(await byName('Nila'))]) {
      await payload.delete({ collection: 'entries', where: { subjects: { in: [p.id] } } })
      await payload.delete({ collection: 'parent-links', where: { or: [{ parent: { equals: p.id } }, { child: { equals: p.id } }] } })
      await payload.delete({ collection: 'partnerships', where: { or: [{ personA: { equals: p.id } }, { personB: { equals: p.id } }] } })
      await payload.delete({ collection: 'people', id: p.id })
    }
  })

  test('writes the plan live, refuses undo while outside records point at it, then restores everything', async () => {
    const family = await loadSnapshot(payload)
    const ids = new Map(family.people.map((p) => [p.givenName, p.id]))
    const kumar = family.people.find((p) => p.givenName === 'Kumar')!
    const mani = family.people.find((p) => p.givenName === 'Mani')!
    const articleBefore = (await payload.find({ collection: 'articles', where: { person: { equals: kumar.id } }, depth: 0 })).docs[0]

    const proposal = fixtureProposal((name) => ids.get(name) ?? null)
    proposal.people.push({ ...proposal.people[0], ref: 'p6', existingId: kumar.id, givenName: 'Kumar' })
    proposal.facts.push({ person: 'p1', field: 'nickname', value: 'Manikutty', quote: 'x', uncertain: null })
    proposal.stories.push({
      about: ['p6'],
      toldBy: null,
      use: 'article',
      title: null,
      text: 'Kumar also taught Mani to swim.',
      occurredOn: null,
      quote: 'x',
      uncertain: null,
    })
    const plan = planTelling(proposal, initialDecisions(proposal, family), family, t)
    expect(plan.errors).toEqual([])

    const applied: Applied = await applyTelling(payload, plan, admin, t)
    const nila = (await byName('Nila'))[0]
    expect(nila).toMatchObject({ _status: 'published', changeSet: applied.changeSet })
    const maniAfter = await payload.findByID({ collection: 'people', id: mani.id, depth: 0 })
    expect(maniAfter.birth?.value).toBe('1965')
    expect(maniAfter.nicknames?.map((n) => n.name)).toContain('Manikutty')
    const article = await payload.findByID({ collection: 'articles', id: articleBefore.id, depth: 0 })
    expect(JSON.stringify(article.body)).toContain('Kumar also taught Mani to swim.')

    // A memory added since about Nila blocks the undo, which changes nothing.
    const outside = await payload.create({
      collection: 'entries',
      data: { type: 'memory', body: 'Nila’s first day at school', subjects: [nila.id], _status: 'published' },
      depth: 0,
    })
    const submission = { status: 'applied' as const, applied: applied as never }
    await expect(undoTelling(payload, submission, t)).rejects.toThrow(/Can’t undo: Nila/)
    expect((await byName('Nila')).length).toBe(1)
    await payload.delete({ collection: 'entries', id: outside.id })

    await undoTelling(payload, submission, t)
    expect(await byName('Nila')).toEqual([])
    expect(await byName('Selvi')).toEqual([])
    const maniUndone = await payload.findByID({ collection: 'people', id: mani.id, depth: 0 })
    expect(maniUndone.birth?.value ?? null).toBeNull()
    expect(maniUndone.nicknames?.map((n) => n.name) ?? []).toEqual(mani.nicknames)
    const articleUndone = await payload.findByID({ collection: 'articles', id: articleBefore.id, depth: 0 })
    expect(JSON.stringify(articleUndone.body)).toBe(JSON.stringify(articleBefore.body))
  })
})
