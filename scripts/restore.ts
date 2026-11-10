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
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'

import { Uint8ArrayWriter } from '@zip.js/zip.js/index-native.js'
import { createTranslator } from 'next-intl'
import { getPayload, type Payload } from 'payload'

import { openBackup, type BackupArchive } from '@/lib/backup/archive'
import type { MediaFile } from '@/lib/backup/format'
import {
  finishRestore,
  newRestoreState,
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
  console.error('Usage: pnpm payload run scripts/restore.ts <backup.zip>')
  process.exit(1)
}

const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
const payload = await getPayload({ config })
const archive = await openBackup(await fs.openAsBlob(file), t)

/** The account that stands in for authors whose accounts aren't restored. */
async function restoringAdmin(payload: Payload) {
  const email = (process.env.RESTORE_AS || process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase()
  if (email) {
    const found = await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0, overrideAccess: true })
    if (found.docs[0]) return found.docs[0].id
    const created = await payload.create({
      collection: 'users',
      data: { email, role: 'admin', status: 'active', password: randomBytes(32).toString('hex') },
      overrideAccess: true,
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

const transport: RestoreTransport = {
  async start() {
    const problem = await restoreProblem(payload, archive.manifest.schema, t)
    if (problem) throw new Error(problem)
    return newRestoreState(await restoringAdmin(payload))
  },
  users: (users, state) => restoreUsers(payload, users, state, { createAccounts: process.env.RESTORE_ACCOUNTS === 'yes' }, t),
  async media(doc, entry, archive, state) {
    const zipped = archive.file(entry.path)
    if (!zipped) {
      state.warnings.push(t('backup.fileMissing', { file: entry.filename }))
      return state
    }
    return restoreMediaFile(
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
      await thumbnailOf(entry, archive),
    )
  },
  records: (slug, items, state) => restoreRecords(payload, slug, items, state, t),
  finish: (users, kinship, state) => finishRestore(payload, users, kinship, state),
  undo: (state) => undoRestore(payload, state, t, 200),
}

let lastStage = ''
try {
  const summary = await runRestore(archive, transport, ({ done, total, stage, collection }) => {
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
    payload.logger.error({ err: error.undoError }, 'Some of what it added could not be removed; delete it before trying again.')
  } else {
    payload.logger.error(`Restore failed; nothing was kept. ${error instanceof Error ? error.message : error}`)
  }
  await archive.close()
  process.exit(1)
}
await archive.close()
process.exit(0)
