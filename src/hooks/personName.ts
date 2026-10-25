import type { PayloadRequest } from 'payload'

import { refId } from '@/lib/family/load'

/** A person's display name for document titles, '?' if unknown. */
export async function personName(req: PayloadRequest, ref: unknown): Promise<string> {
  const id = refId(ref as number)
  if (!id) return '?'
  const person = await req.payload.findByID({ collection: 'people', id, depth: 0, req, disableErrors: true })
  return person?.displayName ?? '?'
}
