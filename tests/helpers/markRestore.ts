/**
 * Leave the note a restore keeps in R2, as if one were in the given state
 * (for backup.e2e.spec.ts, against a scratch LOCAL_STATE_PATH):
 *
 *   pnpm payload run tests/helpers/markRestore.ts stopped|finished|running
 */
import { getPayload } from 'payload'

import config, { mediaBucket } from '../../src/payload.config'
import { writeRestoreNote } from './restoreNote'

const phase = process.argv[2] as 'running' | 'stopped' | 'finished'
if (!['running', 'stopped', 'finished'].includes(phase)) {
  console.error('Usage: pnpm payload run tests/helpers/markRestore.ts stopped|finished|running')
  process.exit(1)
}
await writeRestoreNote(mediaBucket, await getPayload({ config }), phase)
process.exit(0)
