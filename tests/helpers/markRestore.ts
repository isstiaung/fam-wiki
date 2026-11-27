/**
 * Leave the note a restore writes while it runs, as if one had stopped
 * part-way (for backup.e2e.spec.ts, against a scratch LOCAL_STATE_PATH):
 *
 *   pnpm payload run tests/helpers/markRestore.ts
 */
import { markRestoreStarted } from '../../src/lib/backup/restore'
import { mediaBucket } from '../../src/payload.config'

await markRestoreStarted(mediaBucket, 1)
process.exit(0)
