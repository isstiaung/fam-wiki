/**
 * Restore a backup zip into an empty site:
 *
 *   pnpm payload run scripts/restore.ts family-wiki-backup.zip
 *
 * The target is whatever the config connects to: the local database and
 * files by default, another local folder with LOCAL_STATE_PATH, or the live
 * site's D1 and R2 with NODE_ENV=production (needs `wrangler login`; see
 * README, "Move your local data to the live site").
 *
 * RESTORE_AS=<email>     the admin account credited with posts whose author
 *                        isn't restored; created (Google sign-in) if missing.
 *                        Defaults to BOOTSTRAP_ADMIN_EMAIL, then any admin.
 * RESTORE_ACCOUNTS=yes   also create the backup's accounts (no passwords;
 *                        they sign in with Google). Otherwise only accounts
 *                        already on the site, matched by email, are linked.
 *                        The dev seed's @family.local accounts never are.
 *
 *   pnpm payload run scripts/restore.ts clear
 *
 * removes what a restore that stopped part-way (killed, or its machine went
 * to sleep) left on the site: the people, posts, files and the rest it
 * created; anything added since stays, and so do accounts. It refuses while
 * that restore is still running (in a browser tab or another terminal) and
 * once it has finished (see RESTORE in src/lib/backup/restore.ts).
 */
import { randomBytes } from 'node:crypto'

import { Uint8ArrayWriter } from '@zip.js/zip.js/index-native.js'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { openBackup, type BackupArchive } from '@/lib/backup/archive'
import { FileReader } from '@/lib/backup/fileReader'
import type { MediaFile } from '@/lib/backup/format'
import {
  accountContext,
  beginRestore,
  clearPartialRestore,
  completeRestore,
  endRestore,
  finishRestore,
  newRestoreState,
  recordRestoreStep,
  requireRunningRestore,
  RESTORE_HEARTBEAT_MS,
  type RestoreState,
  restoreMediaFile,
  restoreProblem,
  restoreRecords,
  restoreUsers,
  undoRestore,
} from '@/lib/backup/restore'
import { runRestore, UndoFailed, type RestoreTransport } from '@/lib/backup/run'
import messages from '@/messages/en'
import config, { mediaBucket } from '@/payload.config'

const file = process.argv[2]
if (!file) {
  console.error('Usage: pnpm payload run scripts/restore.ts <backup.zip> | clear')
  process.exit(1)
}

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
const payload = await getPayload({ config })

// A word, not a --flag: `payload run` passes a script only its plain arguments.
if (file === 'clear') {
  try {
    for (let done = false; !done; ) ({ done } = await clearPartialRestore(payload, mediaBucket, t, 200))
    payload.logger.info('Removed what the unfinished restore had added. Accounts, and anything added since, were kept.')
    process.exit(0)
  } catch (error) {
    payload.logger.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

const zipFile = new FileReader(file)
const archive = await openBackup(zipFile, t)
for (const missing of archive.manifest.missing ?? []) {
  payload.logger.warn(`${missing.filename}${missing.thumbnail ? ' (its thumbnail)' : ''} was missing from storage when this backup was made.`)
}

/** The account that stands in for authors whose accounts aren't restored. */
async function restoringAdmin(payload: Payload) {
  const email = (process.env.RESTORE_AS || process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase()
  if (email) {
    const found = await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0, overrideAccess: true })
    const account = found.docs[0]
    if (account) {
      // Say an earlier restore (or a sign-in before access was granted) left it a pending member.
      if (account.role !== 'admin' || account.status !== 'active') {
        await payload.update({ collection: 'users', id: account.id, data: { role: 'admin', status: 'active' }, overrideAccess: true, context: accountContext })
        payload.logger.info(`Made ${email} an active admin.`)
      }
      return account.id
    }
    const created = await payload.create({
      collection: 'users',
      data: { email, role: 'admin', status: 'active', password: randomBytes(32).toString('hex') },
      overrideAccess: true,
      // Without it, an account made with nobody signed in is a pending access request.
      context: accountContext,
    })
    payload.logger.info(`Created admin account ${email} (signs in with Google).`)
    return created.id
  }
  const admin = await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1, sort: 'id', depth: 0, overrideAccess: true })
  if (admin.docs[0]) return admin.docs[0].id
  throw new Error('No admin account on the site: set RESTORE_AS=<your Google email>.')
}

/** The photo's thumbnail from the zip, if the backup has one. */
async function thumbnailOf(entry: MediaFile, archive: BackupArchive) {
  const zipped = entry.thumbnail ? archive.file(entry.thumbnail.path) : undefined
  return zipped ? zipped.getData(new Uint8ArrayWriter()) : undefined
}

let restoreId: string | undefined
/**
 * A step: only while the note is still this restore's (it may have been cleared from the admin
 * page meanwhile), and afterwards note what the restore has created (src/lib/backup/restore.ts, RESTORE).
 */
const tracked = async <R extends RestoreState | { state: RestoreState }>(run: () => Promise<R>): Promise<R> => {
  await requireRunningRestore(mediaBucket, restoreId, t)
  const value = await run()
  await recordRestoreStep(mediaBucket, 'state' in value ? value.state : value, t)
  return value
}

const transport: RestoreTransport = {
  async start() {
    const problem = await restoreProblem(payload, archive.manifest.schema, t)
    if (problem) throw new Error(problem)
    const admin = await restoringAdmin(payload)
    restoreId = await beginRestore(mediaBucket, admin, t)
    return newRestoreState(admin, restoreId)
  },
  users: (users, state) => tracked(() => restoreUsers(payload, users, state, { createAccounts: process.env.RESTORE_ACCOUNTS === 'yes' }, t)),
  async media(doc, entry, archive, state) {
    const zipped = archive.file(entry.path)!
    const thumbnail = await thumbnailOf(entry, archive)
    return tracked(() =>
      restoreMediaFile(
        payload,
        mediaBucket,
        doc,
        {
          size: entry.size,
          read: async (onChunk) => {
            await zipped.getData(new WritableStream({ write: (chunk: Uint8Array) => onChunk(chunk) }))
          },
        },
        state,
        thumbnail,
      ),
    )
  },
  records: (slug, items, state) => tracked(() => restoreRecords(payload, slug, items, state, t)),
  finish: (users, kinship, state) => tracked(() => finishRestore(payload, users, kinship, state)),
  complete: (state) => completeRestore(mediaBucket, state, t),
  undo: (state) => tracked(() => undoRestore(payload, state, t, 200)),
  end: (state) => endRestore(mediaBucket, state.restoreId),
}

// A big file can take many minutes: keep saying the restore is alive, so nobody clears it meanwhile.
const heartbeat = setInterval(() => {
  if (restoreId) recordRestoreStep(mediaBucket, { restoreId }, t).catch(() => {})
}, RESTORE_HEARTBEAT_MS)

let lastStage = ''
try {
  const summary = await runRestore(archive, transport, t, ({ done, total, stage, collection }) => {
    const label = collection ? `${stage} (${collection})` : stage
    if (label !== lastStage) payload.logger.info(`Restoring ${label}… ${done}/${total}`)
    lastStage = label
  })
  payload.logger.info(
    `Restored ${Object.entries(summary.counts)
      .map(([what, n]) => `${n} ${what}`)
      .join(', ')}.`,
  )
  for (const account of summary.created) payload.logger.info(`Created account ${account.email} (${account.role}).`)
  for (const warning of summary.warnings) payload.logger.warn(warning)
} catch (error) {
  if (error instanceof UndoFailed) {
    payload.logger.error({ err: error.cause }, 'Restore failed.')
    payload.logger.error({ err: error.undoError }, 'Some of what it added could not be removed. Run `pnpm payload run scripts/restore.ts clear` before trying again.')
  } else {
    payload.logger.error(`Restore failed; nothing was kept. ${error instanceof Error ? error.message : error}`)
  }
  clearInterval(heartbeat)
  await archive.close()
  await zipFile.close()
  process.exit(1)
}
clearInterval(heartbeat)
await archive.close()
await zipFile.close()
process.exit(0)
