import type { Payload, Where } from 'payload'
import { describe, expect, it } from 'vitest'

import {
  beginRestore,
  clearPartialRestore,
  completeRestore,
  endRestore,
  newRestoreState,
  recordRestoreStep,
  requireRunningRestore,
  RESTORE,
  RESTORE_QUIET_MS,
  restoreMarker,
  restoreStatus,
  type RestoreMarker,
} from '@/lib/backup/restore'
import { canTransition } from '@/lib/stateMachine'
import { t } from './translator'

/** R2, in memory, with the conditional puts the marker relies on. */
function memoryBucket() {
  const objects = new Map<string, { body: string; etag: string }>()
  let n = 0
  const bucket = {
    async get(key: string) {
      const o = objects.get(key)
      return o ? { etag: o.etag, json: async () => JSON.parse(o.body), text: async () => o.body } : null
    },
    async put(key: string, body: string, options?: { onlyIf?: Headers | { etagMatches?: string } }) {
      const current = objects.get(key)
      const onlyIf = options?.onlyIf
      if (onlyIf instanceof Headers && onlyIf.get('If-None-Match') === '*' && current) return null
      if (onlyIf && !(onlyIf instanceof Headers) && onlyIf.etagMatches && current?.etag !== onlyIf.etagMatches) return null
      const etag = `e${++n}`
      objects.set(key, { body, etag })
      return { etag }
    },
    async delete(key: string) {
      objects.delete(key)
    },
  }
  return { bucket: bucket as unknown as R2Bucket, objects }
}

type Row = { id: number; createdAt: string }

function matches(row: Row, where?: Where): boolean {
  if (!where) return true
  if (where.or) return (where.or as Where[]).some((w) => matches(row, w))
  if (where.and) return (where.and as Where[]).every((w) => matches(row, w))
  const id = where.id as { in?: number[] } | undefined
  if (id?.in) return id.in.includes(row.id)
  const createdAt = where.createdAt as { less_than?: string } | undefined
  if (createdAt?.less_than) return row.createdAt < createdAt.less_than
  return true
}

/** Just enough of Payload for clearing: find and delete, by id or creation date. */
function memorySite(rows: Record<string, Row[]>) {
  const payload = {
    async find({ collection, where, limit }: { collection: string; where?: Where; limit?: number }) {
      const docs = (rows[collection] ?? []).filter((r) => matches(r, where))
      return { docs: limit ? docs.slice(0, limit) : docs }
    },
    async delete({ collection, where }: { collection: string; where: Where }) {
      const gone = (rows[collection] ?? []).filter((r) => matches(r, where))
      rows[collection] = (rows[collection] ?? []).filter((r) => !gone.includes(r))
      return { docs: gone, errors: [] as Error[] }
    },
    async update() {
      return {}
    },
  } as unknown as Payload
  return { payload, rows }
}

const MARKER = '_restore/in-progress.json'
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

async function clearAll(payload: Payload, bucket: R2Bucket) {
  for (let done = false; !done; ) ({ done } = await clearPartialRestore(payload, bucket, t))
}

describe('the restore marker', () => {
  it('declares how a restore moves on, and that only a stopped one can be cleared', () => {
    expect(canTransition(RESTORE, 'clear', 'stopped', 'admin')).toBe(true)
    expect(canTransition(RESTORE, 'clear', 'running')).toBe(false)
    expect(canTransition(RESTORE, 'clear', 'finished')).toBe(false)
    expect(canTransition(RESTORE, 'start', 'running')).toBe(false)
  })

  it('tells a restore running elsewhere from one that stopped part-way, and from one that finished', () => {
    const base = { id: 'r', startedAt: minutesAgo(30), by: 1, created: {} }
    expect(restoreStatus(null)).toBe('none')
    expect(restoreStatus({ ...base, phase: 'running', heartbeatAt: minutesAgo(1) })).toBe('running')
    expect(restoreStatus({ ...base, phase: 'running', heartbeatAt: minutesAgo(RESTORE_QUIET_MS / 60_000 + 1) })).toBe('stopped')
    expect(restoreStatus({ ...base, phase: 'finished', heartbeatAt: minutesAgo(60) })).toBe('finished')
    // A note left by an older version of the wiki: no heartbeat, never finished.
    expect(restoreStatus({ startedAt: minutesAgo(60), by: 1 } as RestoreMarker)).toBe('stopped')
  })

  it('refuses a second restore while one is running, in another tab or on the command line', async () => {
    const { bucket } = memoryBucket()
    await beginRestore(bucket, 1, t)
    await expect(beginRestore(bucket, 2, t)).rejects.toThrow(/already running/)
  })

  it('records what each step created, and refuses steps from a restore that was replaced', async () => {
    const { bucket } = memoryBucket()
    const state = newRestoreState(1, await beginRestore(bucket, 1, t))
    state.ids.people = { '11': 101, '12': 102 }
    state.ids.media = { '3': 33 }
    await recordRestoreStep(bucket, state, t)
    expect((await restoreMarker(bucket))?.created).toEqual({ people: [101, 102], media: [33] })
    await expect(recordRestoreStep(bucket, { ...state, restoreId: 'someone-else' }, t)).rejects.toThrow(/stopped or cleared/)
  })

  it('checks the note before a step writes: only the running restore it belongs to may go on', async () => {
    const { bucket } = memoryBucket()
    // No restore at all, e.g. cleared from another tab.
    await expect(requireRunningRestore(bucket, 'gone', t)).rejects.toThrow(/stopped or cleared/)
    const state = newRestoreState(1, await beginRestore(bucket, 1, t))
    await expect(requireRunningRestore(bucket, state.restoreId, t)).resolves.toBeUndefined()
    await expect(requireRunningRestore(bucket, 'someone-else', t)).rejects.toThrow(/stopped or cleared/)
    await expect(requireRunningRestore(bucket, undefined, t)).rejects.toThrow(/stopped or cleared/)
    // Finished: nothing more may be written under its name.
    await completeRestore(bucket, state, t)
    await expect(requireRunningRestore(bucket, state.restoreId, t)).rejects.toThrow(/stopped or cleared/)
  })
})

describe('clearing an unfinished restore', () => {
  const site = () =>
    memorySite({
      // 101 and 102 were restored (with the backup's creation dates); 103 was added on this site since.
      people: [
        { id: 101, createdAt: '2020-01-01T00:00:00.000Z' },
        { id: 102, createdAt: '2020-01-01T00:00:00.000Z' },
        { id: 103, createdAt: new Date().toISOString() },
      ],
      media: [
        { id: 33, createdAt: minutesAgo(20) },
        { id: 34, createdAt: new Date().toISOString() },
      ],
    })

  it('never clears a restore that finished, even if its note was left behind', async () => {
    const { bucket } = memoryBucket()
    const state = newRestoreState(1, await beginRestore(bucket, 1, t))
    state.ids.people = { '11': 101, '12': 102 }
    await completeRestore(bucket, state, t)
    const { payload, rows } = site()
    await expect(clearAll(payload, bucket)).rejects.toThrow(/finished/)
    expect(rows.people).toHaveLength(3)
  })

  it('never clears a restore still running in another tab', async () => {
    const { bucket, objects } = memoryBucket()
    const marker: RestoreMarker = { id: 'r', phase: 'running', startedAt: minutesAgo(10), heartbeatAt: minutesAgo(1), by: 1, created: { people: [101] } }
    objects.set(MARKER, { body: JSON.stringify(marker), etag: 'x' })
    const { payload, rows } = site()
    await expect(clearAll(payload, bucket)).rejects.toThrow(/still running/)
    expect(rows.people).toHaveLength(3)
  })

  it('removes only what the stopped restore created, keeping what was added since', async () => {
    const { bucket, objects } = memoryBucket()
    const startedAt = minutesAgo(30)
    // Its last step's people weren't recorded (killed mid-step), but they kept the backup's dates.
    const marker: RestoreMarker = { id: 'r', phase: 'running', startedAt, heartbeatAt: minutesAgo(20), by: 1, created: { people: [101], media: [33] } }
    objects.set(MARKER, { body: JSON.stringify(marker), etag: 'x' })
    const { payload, rows } = site()
    await clearAll(payload, bucket)
    expect(rows.people.map((r) => r.id)).toEqual([103])
    expect(rows.media.map((r) => r.id)).toEqual([34])
    expect(objects.has(MARKER)).toBe(false)
  })

  it('refuses when no restore left a note', async () => {
    const { bucket } = memoryBucket()
    const { payload } = site()
    await expect(clearAll(payload, bucket)).rejects.toThrow(/no unfinished restore/)
  })

  it('lets a new restore start once the last one finished, and ends only its own note', async () => {
    const { bucket } = memoryBucket()
    const first = newRestoreState(1, await beginRestore(bucket, 1, t))
    await completeRestore(bucket, first, t)
    const second = await beginRestore(bucket, 2, t)
    await endRestore(bucket, first.restoreId)
    expect((await restoreMarker(bucket))?.id).toBe(second)
    await endRestore(bucket, second)
    expect(await restoreMarker(bucket)).toBeNull()
  })
})
