import { readTicket, uploadPart } from '@/lib/directUpload'
import { mediaBucket } from '@/payload.config'
import { uploadRoute } from '../handler'

/** One part of a direct upload: `?n=<part>`, the token in `X-Upload-Token`, the bytes as the body. */
export const POST = uploadRoute(async ({ request, payload, user, t }) => {
  const ticket = readTicket(request.headers.get('x-upload-token'), payload.secret, user, t)
  const n = Number(request.nextUrl.searchParams.get('n'))
  const part = await uploadPart(mediaBucket, ticket, n, await request.arrayBuffer(), t)
  return Response.json({ partNumber: part.partNumber, etag: part.etag })
})
