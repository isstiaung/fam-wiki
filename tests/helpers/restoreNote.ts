import type { Payload } from 'payload'

import { CONTENT } from '../../src/lib/backup/format'
import { RESTORE_QUIET_MS, type RestoreMarker } from '../../src/lib/backup/restore'

const MARKER = '_restore/in-progress.json'

/**
 * Leave the note a restore keeps in R2 (RESTORE in src/lib/backup/restore.ts),
 * as one would: `running` (still taking steps, in another tab), `stopped`
 * (gone quiet part-way; it lists everything on the site as created by it) or
 * `finished` (completed, but its note couldn't be removed).
 */
export async function writeRestoreNote(bucket: R2Bucket, payload: Payload, phase: 'running' | 'stopped' | 'finished') {
  const created: RestoreMarker['created'] = {}
  if (phase !== 'running') {
    for (const slug of CONTENT) {
      const { docs } = await payload.find({ collection: slug, pagination: false, depth: 0, select: {}, overrideAccess: true })
      if (docs.length) created[slug] = docs.map((d) => d.id as number)
    }
  }
  const now = Date.now()
  const marker: RestoreMarker = {
    id: `test-${phase}`,
    phase: phase === 'finished' ? 'finished' : 'running',
    startedAt: new Date(now).toISOString(),
    heartbeatAt: new Date(phase === 'stopped' ? now - RESTORE_QUIET_MS - 60_000 : now).toISOString(),
    by: 1,
    created,
  }
  await bucket.put(MARKER, JSON.stringify(marker))
}

export const removeRestoreNote = (bucket: R2Bucket) => bucket.delete(MARKER)
