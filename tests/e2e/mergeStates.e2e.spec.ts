import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { applyMerge, loadMerge, MERGE_KEY, mergeLogs, undoMerge } from '../../src/lib/merge/apply'
import { planMerge } from '../../src/lib/merge/plan'
import messages from '../../src/messages/en'
import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types'

// No browser: a merge's record (MERGE in src/lib/merge/apply.ts) against the
// local dev database. It's written before the merge changes anything, so a
// merge that dies part-way can still be undone, and undo runs once.

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
const NAME = 'Mergestatus'
let payload: Payload
let admin: User

const people = async () => (await payload.find({ collection: 'people', where: { givenName: { equals: NAME } }, depth: 0, sort: 'id' })).docs

/** Two copies of one person, the copy with a memory, as an import might leave. */
async function duplicates() {
  const data = { givenName: NAME, gender: 'female' as const, _status: 'published' as const }
  const kept = await payload.create({ collection: 'people', data, depth: 0 })
  const removed = await payload.create({ collection: 'people', data: { ...data, occupation: 'Potter' }, depth: 0 })
  await payload.create({ collection: 'entries', data: { type: 'memory', body: `${NAME} memory`, subjects: [removed.id], _status: 'published' }, depth: 0 })
  return { kept: kept.id, removed: removed.id }
}

/** Payload, except that the merge's last write and anything after it fail: as if its request had died. */
function dyingPayload() {
  let dead = false
  return new Proxy(payload, {
    get(target, prop, receiver) {
      if (prop === 'delete')
        return async (args: { collection: string }) => {
          if (args.collection === 'people') dead = true
          if (dead) throw new Error('Worker killed')
          return target.delete(args as never)
        }
      if (prop === 'create' || prop === 'update')
        return async (args: { collection: string }) => {
          if (dead && args.collection !== 'payload-kv') throw new Error('Worker killed')
          return (target[prop] as (a: unknown) => Promise<unknown>)(args)
        }
      return Reflect.get(target, prop, receiver)
    },
  })
}

test.describe('Merge records', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    admin = (await payload.find({ collection: 'users', where: { email: { equals: 'admin@family.local' } } })).docs[0]
  })

  test.afterAll(async () => {
    for (const p of await people()) {
      await payload.delete({ collection: 'entries', where: { subjects: { in: [p.id] } } })
      await payload.delete({ collection: 'people', id: p.id })
    }
    await payload.delete({ collection: 'payload-kv', where: { 'data.kept.name': { equals: NAME } } as never }).catch(() => {})
  })

  test('a merge that dies part-way leaves a record, and its undo puts things back', async () => {
    const ids = await duplicates()
    const loaded = (await loadMerge(payload, ids.kept, ids.removed))!
    const plan = planMerge(loaded.ctx, {}, t)
    expect(plan.errors).toEqual([])
    await expect(applyMerge(dyingPayload(), loaded, plan, admin, t)).rejects.toThrow('Worker killed')

    const log = (await mergeLogs(payload)).find((l) => l.kept.id === ids.kept)
    expect(log).toMatchObject({ status: 'running' })
    // The memory moved before the merge died.
    const memory = (await payload.find({ collection: 'entries', where: { body: { equals: `${NAME} memory` } }, depth: 0 })).docs[0]
    expect(memory.subjects).toEqual([ids.kept])

    await undoMerge(payload, log!, admin, t)
    const after = (await payload.find({ collection: 'entries', where: { body: { equals: `${NAME} memory` } }, depth: 0 })).docs[0]
    expect(after.subjects).toEqual([ids.removed])
    expect((await people()).map((p) => p.id)).toEqual([ids.kept, ids.removed])
  })

  test('two tabs undoing the same merge bring the copy back once', async () => {
    for (const p of await people()) {
      await payload.delete({ collection: 'entries', where: { subjects: { in: [p.id] } } })
      await payload.delete({ collection: 'people', id: p.id })
    }
    const ids = await duplicates()
    const loaded = (await loadMerge(payload, ids.kept, ids.removed))!
    const log = await applyMerge(payload, loaded, planMerge(loaded.ctx, {}, t), admin, t)
    expect(log.status).toBe('done')
    const results = await Promise.allSettled([undoMerge(payload, log, admin, t), undoMerge(payload, log, admin, t)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await people()).toHaveLength(2)
    const stored = await payload.kv.get<{ status: string }>(`${MERGE_KEY}${log.id}`)
    expect(stored?.status).toBe('undone')
  })
})
