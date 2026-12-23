import { NextResponse, type NextRequest } from 'next/server.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isActive } from '@/access'
import { saveUploads } from '@/lib/uploads'
import config from '@/payload.config'

/**
 * Android share target (see app/manifest.ts). Saves the shared files to the
 * signed-in member, then opens "Add a memory" with them attached and any
 * shared text pre-filled. Only the uploader can see the files until they're
 * part of a published post; unfiled ones are tidied after a day (uploads.ts).
 */
export async function POST(request: NextRequest) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  // 303 turns the POST into a GET for the page we send them to.
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303)
  if (!isActive(user)) return to('/login?redirect=%2Fadd')

  const form = await request.formData()
  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0)
  const text = [form.get('title'), form.get('text'), form.get('url')]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .join('\n')
    .slice(0, 5000)

  let ids: number[] = []
  try {
    ids = await saveUploads(payload, user, files, await getTranslations('lib'))
  } catch (e) {
    const message = e instanceof Error ? e.message : (await getTranslations('actions'))('uploadFailed')
    return to(`/add?error=${encodeURIComponent(message)}`)
  }

  const query = new URLSearchParams()
  if (ids.length) query.set('media', ids.join(','))
  if (text) query.set('text', text)
  return to(`/add?${query}`)
}
