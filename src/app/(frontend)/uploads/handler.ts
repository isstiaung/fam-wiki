import type { NextRequest } from 'next/server.js'
import { getTranslations } from 'next-intl/server'
import { getPayload, type Payload } from 'payload'

import { isActive } from '@/access'
import { UploadError } from '@/lib/directUpload'
import type { LibTranslator } from '@/lib/translator'
import config from '@/payload.config'
import type { User } from '@/payload-types'

interface UploadRequest {
  request: NextRequest
  payload: Payload
  user: User
  t: LibTranslator
}

/**
 * The direct upload routes (start, part, complete, abort) are for signed-in
 * members only, and answer in JSON: `{ error }` with a message to show.
 * Payload's session cookie is SameSite=Lax and the routes take JSON or a
 * custom header, so another site can't make a browser call them.
 */
export function uploadRoute(run: (args: UploadRequest) => Promise<Response>) {
  return async (request: NextRequest) => {
    const payload = await getPayload({ config })
    const t = await getTranslations('lib')
    const { user } = await payload.auth({ headers: request.headers })
    if (!isActive(user)) return Response.json({ error: t('uploads.signIn') }, { status: 401 })
    try {
      return await run({ request, payload, user, t })
    } catch (error) {
      if (error instanceof UploadError) return Response.json({ error: error.message }, { status: error.status })
      payload.logger.error({ err: error }, 'Direct upload failed')
      return Response.json({ error: t('uploads.failed') }, { status: 500 })
    }
  }
}

/** A JSON body, or {} when it isn't one. */
export async function jsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return {}
  const body: unknown = await request.json().catch(() => ({}))
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
}
