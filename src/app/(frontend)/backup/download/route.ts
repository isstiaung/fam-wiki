import type { NextRequest } from 'next/server.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import { backupFilename, writeBackup } from '@/lib/backup/export'
import config, { mediaBucket } from '@/payload.config'

/**
 * The full backup as a zip, for admins. Streamed as it's written, so the
 * Worker never holds the archive (or a whole video) in memory.
 */
export async function GET(request: NextRequest) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!isAdmin(user)) {
    const t = await getTranslations('lib')
    return new Response(t('backup.onlyAdmins'), { status: 403 })
  }
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  writeBackup(payload, mediaBucket, writable).catch((error) => payload.logger.error({ err: error }, 'Backup failed'))
  return new Response(readable, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${backupFilename()}"`,
      'Cache-Control': 'no-store',
    },
  })
}
