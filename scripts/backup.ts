/**
 * Write a full backup of the site to a zip file:
 *
 *   pnpm payload run scripts/backup.ts [file.zip]
 *
 * Reads the local database and files (.wrangler/state), or another local
 * folder with LOCAL_STATE_PATH, or the live site with NODE_ENV=production
 * (needs `wrangler login`). Same archive as Admin → Backup & restore.
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import { Writable } from 'node:stream'

import { getPayload } from 'payload'

import { backupFilename, writeBackup } from '@/lib/backup/export'
import config, { mediaBucket } from '@/payload.config'

const out = process.argv[2] || backupFilename()

const commit = (() => {
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return null
  }
})()

const payload = await getPayload({ config })
const manifest = await writeBackup(payload, mediaBucket, Writable.toWeb(fs.createWriteStream(out)) as WritableStream<Uint8Array>, { commit })
const { mediaFiles, ...counts } = manifest.counts
payload.logger.info(
  `Backed up to ${out}: ${Object.entries(counts)
    .map(([what, n]) => `${n} ${what}`)
    .join(', ')}, ${mediaFiles} files.`,
)
process.exit(0)
