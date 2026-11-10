import { startUpload } from '@/lib/directUpload'
import { mediaBucket } from '@/payload.config'
import { jsonBody, uploadRoute } from '../handler'

/** Begin a direct upload: `{ name, type, size }` → `{ token, partSize, parts }`. */
export const POST = uploadRoute(async ({ request, payload, user, t }) => {
  const body = await jsonBody(request)
  const file = { name: String(body.name ?? ''), type: String(body.type ?? ''), size: Number(body.size) }
  return Response.json(await startUpload(payload, mediaBucket, user, file, t))
})
