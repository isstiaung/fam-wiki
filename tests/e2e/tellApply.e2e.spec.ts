import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { pendingRecordIds, rejectDraft, saveDraft } from '../../src/lib/moderation'
import { applyTelling, loadSnapshot, undoTelling, type Applied } from '../../src/lib/tell/apply'
import { fixtureProposal } from '../../src/lib/tell/fixture'
import { initialDecisions, planTelling } from '../../src/lib/tell/review'
import messages from '../../src/messages/en'
import config from '../../src/payload.config.js'
import type { Person, User } from '../../src/payload-types'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// No browser: against the local dev database with the dev seed, applies the
// sample proposal (plus an article paragraph and a nickname), then undoes it.

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
let payload: Payload
let admin: User
let member: User
const submissions: number[] = []
const seeded: (Pick<Person, 'id' | 'birth' | 'nativePlace' | 'occupation' | 'nakshatram' | 'nicknames'>)[] = []

const byName = async (givenName: string) =>
  (await payload.find({ collection: 'people', where: { givenName: { equals: givenName } }, depth: 0 })).docs

test.describe('Tell the wiki apply and undo', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    admin = (await payload.find({ collection: 'users', where: { email: { equals: ADMIN.email } } })).docs[0]
    member = (await payload.find({ collection: 'users', where: { email: { equals: MEMBER.email } } })).docs[0]
    // The seed's people the sample proposal changes, to put back whatever a failed run leaves.
    for (const name of ['Mani', 'Venkatesan']) {
      const [p] = await byName(name)
      seeded.push({ id: p.id, birth: p.birth, nativePlace: p.nativePlace ?? null, occupation: p.occupation ?? null, nakshatram: p.nakshatram ?? null, nicknames: p.nicknames ?? [] })
    }
  })

  test.afterAll(async () => {
    for (const id of submissions) await payload.delete({ collection: 'tell-submissions', id }).catch(() => {})
    for (const { id, ...data } of seeded) {
      if ((await pendingRecordIds(payload, 'people', [id])).size) await rejectDraft(payload, 'people', String(id))
      await payload.update({ collection: 'people', id, data: { ...data, _status: 'published' } })
    }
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

  /** The sample proposal, applied: Mani gets a birth year and Nila and Selvi are added. */
  async function applySample() {
    const family = await loadSnapshot(payload)
    const ids = new Map(family.people.map((p) => [p.givenName, p.id]))
    const proposal = fixtureProposal((name) => ids.get(name) ?? null)
    const plan = planTelling(proposal, initialDecisions(proposal, family), family, t)
    expect(plan.errors).toEqual([])
    const mani = family.people.find((p) => p.givenName === 'Mani')!
    return { applied: await applyTelling(payload, plan, admin, t), mani }
  }

  test('undo waits while a member’s change to someone it updated is in the review queue', async ({ browser }) => {
    const { applied, mani } = await applySample()
    // Priya proposes an edit to Mani: a draft on top of his live record.
    await saveDraft(payload, 'people', member, { occupation: 'E2E unreviewed occupation' }, mani.id)
    const live = () => payload.findByID({ collection: 'people', id: mani.id, depth: 0 })
    const draft = () => payload.findByID({ collection: 'people', id: mani.id, depth: 0, draft: true })

    const submission = { status: 'applied' as const, applied: applied as never }
    await expect(undoTelling(payload, submission, t)).rejects.toThrow(/Mani.*waiting for review/)
    // Nothing moved: the draft is still a draft, and what the submission wrote is still there.
    expect((await live()).occupation ?? null).not.toBe('E2E unreviewed occupation')
    expect((await live()).birth?.value).toBe('1965')
    expect(await draft()).toMatchObject({ _status: 'draft', occupation: 'E2E unreviewed occupation' })
    expect((await byName('Nila')).length).toBe(1)

    // The same for an apply that stopped part-way: "Put back what it wrote" waits too.
    const stuck = await payload.create({
      collection: 'tell-submissions',
      data: { title: 'E2E stuck apply', status: 'applying', text: 'x', error: 'stopped', changeSet: applied.changeSet, applied: applied as never, createdBy: admin.id },
    })
    submissions.push(stuck.id)
    const arjun = await signedIn(browser, ADMIN)
    await arjun.goto(`${BASE}/tell/${stuck.id}`)
    await arjun.getByRole('button', { name: 'Put back what it wrote' }).click()
    await expect(arjun.getByRole('alert').filter({ hasText: 'waiting for review' })).toContainText('Mani')
    expect((await live()).occupation ?? null).not.toBe('E2E unreviewed occupation')
    expect((await live()).birth?.value).toBe('1965')
    expect((await payload.findByID({ collection: 'tell-submissions', id: stuck.id, depth: 0 })).status).toBe('applying')

    // Once the queue has decided, the undo goes through.
    await rejectDraft(payload, 'people', String(mani.id))
    await undoTelling(payload, submission, t)
    expect((await live()).birth?.value ?? null).toBeNull()
    expect(await byName('Nila')).toEqual([])
  })

  test('undo skips a change to a record that has since gone (merged away), and says so', async () => {
    const { applied, mani } = await applySample()
    // As after a merge deleted an article this submission had added a paragraph to.
    const gone = { collection: 'articles' as const, id: 987654321, before: { body: null as unknown }, after: { body: { root: {} } as unknown } }
    const submission = { status: 'undoing' as const, applied: { ...applied, updated: [...applied.updated, gone] } as never }
    const result = await undoTelling(payload, submission, t)
    expect(result.warnings).toEqual([expect.stringContaining('no longer exists')])
    expect((await payload.findByID({ collection: 'people', id: mani.id, depth: 0 })).birth?.value ?? null).toBeNull()
    expect(await byName('Nila')).toEqual([])
  })

  test('a proposal that can’t be shown still offers Read again', async ({ browser }) => {
    const broken = await payload.create({
      collection: 'tell-submissions',
      data: { title: 'E2E unreadable proposal', status: 'ready', text: 'x', proposal: { not: 'a proposal' } as never, createdBy: admin.id },
    })
    submissions.push(broken.id)
    const arjun = await signedIn(browser, ADMIN)
    await arjun.goto(`${BASE}/tell/${broken.id}`)
    await expect(arjun.getByText('can’t be shown')).toBeVisible()
    await expect(arjun.getByRole('button', { name: 'Read again' })).toBeVisible()
  })
})
