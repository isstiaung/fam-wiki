import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { expect, test } from '@playwright/test'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { finishImport, importStep, recentImports, signOps, startImport, undoImport } from '../../src/lib/import/apply'
import { diffImport } from '../../src/lib/import/diff'
import { planImport } from '../../src/lib/import/plan'
import { IMPORT_FIELDS } from '../../src/lib/import/values'
import { loadWikiState } from '../../src/lib/import/wiki'
import messages from '../../src/messages/en'
import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types'

// No browser: an import's states (IMPORT in src/lib/import/status.ts) against
// the local dev database. Undo never runs over an import still running in
// another tab; it does finish one that stopped part-way.

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
const SOURCE = 'State machine test sheet'
let payload: Payload
let admin: User

const people = () => payload.find({ collection: 'people', where: { importSource: { equals: SOURCE } }, depth: 0 })

/** Start an import of one person and write its first batch, as the admin page would. */
async function startOne() {
  const plan = planImport('key,given_name,gender\nsm1,Statemachina,F\n', t)
  const diff = diffImport(plan, SOURCE, await loadWikiState(payload, SOURCE), t)
  const ops = signOps(payload, SOURCE, diff, plan.fields ?? [...IMPORT_FIELDS])
  const changeSet = await startImport(payload, admin, SOURCE)
  await importStep(payload, admin, changeSet, 'create', ops.create, {}, t)
  return changeSet
}

/** As if the tab running it had closed some minutes ago. */
async function goQuiet(changeSet: string) {
  const old = new Date(Date.now() - 10 * 60_000).toISOString()
  await (payload.db as unknown as { drizzle: { run: (q: unknown) => Promise<unknown> } }).drizzle.run(
    sql`update imports set updated_at = ${old} where change_set = ${changeSet}`,
  )
}

async function undoAll(changeSet: string) {
  for (let i = 0; i < 50; i++) if ((await undoImport(payload, changeSet, t)).done) return
}

test.describe('Import states', () => {
  test.beforeAll(async () => {
    payload = await getPayload({ config })
    admin = (await payload.find({ collection: 'users', where: { email: { equals: 'admin@family.local' } } })).docs[0]
  })

  test.afterAll(async () => {
    await payload.delete({ collection: 'imports', where: { source: { equals: SOURCE } } })
    await payload.delete({ collection: 'people', where: { importSource: { equals: SOURCE } } })
  })

  test('undo refuses an import still running in another tab, and finishes one that stopped', async () => {
    const changeSet = await startOne()
    expect((await people()).totalDocs).toBe(1)
    expect((await recentImports(payload)).find((i) => i.changeSet === changeSet)).toMatchObject({ state: 'applying' })

    await expect(undoImport(payload, changeSet, t)).rejects.toThrow(/still running/)
    expect((await people()).totalDocs).toBe(1)

    await goQuiet(changeSet)
    expect((await recentImports(payload)).find((i) => i.changeSet === changeSet)).toMatchObject({ state: 'stopped', unfinished: true })
    await undoAll(changeSet)
    expect((await people()).totalDocs).toBe(0)
    expect((await recentImports(payload)).find((i) => i.changeSet === changeSet)).toBeUndefined()
  })

  test('a finished import is undone once, even if two tabs ask together', async () => {
    const changeSet = await startOne()
    await finishImport(payload, changeSet, t)
    const results = await Promise.allSettled([undoImport(payload, changeSet, t), undoImport(payload, changeSet, t)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    await undoAll(changeSet)
    expect((await people()).totalDocs).toBe(0)
  })

  test('the import’s own run takes back what it wrote after a failed batch, though still running', async () => {
    const changeSet = await startOne()
    let done = false
    for (let i = 0; i < 50 && !done; i++) done = (await undoImport(payload, changeSet, t, { abandon: true })).done
    expect((await people()).totalDocs).toBe(0)
  })
})
