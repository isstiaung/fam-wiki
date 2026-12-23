'use server'

import { cookies, headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import { secureCookies } from '@/auth/cookies'
import { safeReturnTo } from '@/auth/returnTo'
import { VIEW_AS_COOKIE, viewAsValue, withoutViewOnly } from '@/lib/viewAs'
import config from '@/payload.config'
import { firstId, text } from './formInput'

// Turning "view as a member" on and off. These don't go through
// requireViewer, which refuses every other action while it's on.

/** Admin-only pages a member would get "not found" on; viewing as one starts at home instead. */
const ADMIN_ONLY = /^\/(tell|admin)(\/|$|\?)/

export async function startViewingAs(formData: FormData) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  const back = safeReturnTo(text(formData, 'back'))
  if (!isAdmin(user)) redirect(back)

  ;(await cookies()).set(VIEW_AS_COOKIE, viewAsValue({ personId: firstId(formData, 'person') }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(),
    path: '/',
    // A preview, not a setting: it lapses on its own if never switched off.
    maxAge: 60 * 60 * 12,
  })
  redirect(ADMIN_ONLY.test(back) ? '/' : back)
}

export async function stopViewingAs(formData: FormData) {
  ;(await cookies()).delete(VIEW_AS_COOKIE)
  redirect(withoutViewOnly(text(formData, 'back')))
}
