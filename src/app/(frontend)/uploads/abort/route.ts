import { abortUpload, readTicket } from '@/lib/directUpload'
import { mediaBucket } from '@/payload.config'
import { jsonBody, uploadRoute } from '../handler'

/** Cancel a direct upload: `{ token }`. R2 throws the parts away. */
export const POST = uploadRoute(async ({ request, payload, user, t }) => {
  const body = await jsonBody(request)
  await abortUpload(mediaBucket, readTicket(body.token, payload.secret, user, t))
  return new Response(null, { status: 204 })
})
