import { completeUpload, readTicket } from '@/lib/directUpload'
import { mediaBucket } from '@/payload.config'
import { jsonBody, uploadRoute } from '../handler'

/** Finish a direct upload: `{ token, parts }` → the new media item's `{ id, filename }`. */
export const POST = uploadRoute(async ({ request, payload, user, t }) => {
  const body = await jsonBody(request)
  const ticket = readTicket(body.token, payload.secret, user, t)
  return Response.json(await completeUpload(payload, mediaBucket, user, ticket, body.parts, t))
})
