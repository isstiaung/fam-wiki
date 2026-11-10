import { timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server.js'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import { removeOrphans } from '@/lib/uploads'
import config from '@/payload.config'

/** Whether the request carries CRON_SECRET, compared in constant time. */
function fromScheduler(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  const given = request.headers.get('authorization')?.replace(/^Bearer /, '')
  if (!secret || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Nightly tidy-up of files shared into the app but never added to a post.
 * Called by the Worker's cron trigger (custom-worker.ts) with CRON_SECRET,
 * or by a signed-in admin to run it by hand.
 */
export async function POST(request: NextRequest) {
  const payload = await getPayload({ config })
  if (!fromScheduler(request)) {
    const { user } = await payload.auth({ headers: request.headers })
    if (!isAdmin(user)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  }
  const removed = await removeOrphans(payload)
  payload.logger.info({ removed }, 'Removed unattached uploads')
  return NextResponse.json({ removed })
}
