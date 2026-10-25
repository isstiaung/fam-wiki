import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload, type Payload } from 'payload'

import { loadKinshipOverrides, refId } from '@/lib/family/load'
import type { KinshipOptions } from '@/lib/family/kinship'
import { LANGUAGES, type Language } from '@/lib/family/kinship/terms'
import type { ViewerRole } from '@/lib/family/types'
import config from '@/payload.config'
import type { User } from '@/payload-types'

type SearchParams = Record<string, string | string[] | undefined>

/** The current path with its query string, for returning here after sign-in. */
export function currentPath(path: string, searchParams: SearchParams): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(searchParams)) {
    for (const v of [value ?? []].flat()) query.append(key, v)
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

export interface Viewer {
  payload: Payload
  user: User
  role: ViewerRole
  /** The viewer's own person in the tree, if they've claimed one. */
  personId?: string
  language: Language
  /** Family-specific kinship terms, for every kinship() call on the page. */
  kinship: KinshipOptions
}

/**
 * The signed-in viewer, or a redirect to sign in. `lang` (from the query
 * string) overrides the saved kinship language for quick switching.
 */
export async function requireViewer(returnTo: string, lang?: string): Promise<Viewer> {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!user) redirect(`/login?redirect=${encodeURIComponent(returnTo)}`)
  // Normally stopped at sign-in; this covers an account set back to pending mid-session.
  if (user.status === 'pending') redirect('/login?error=pending')

  const saved = (user.kinshipLanguage ?? 'en') as Language
  return {
    payload,
    user,
    role: user.role === 'admin' ? 'admin' : 'member',
    personId: refId(user.person),
    language: (LANGUAGES as readonly string[]).includes(lang ?? '') ? (lang as Language) : saved,
    kinship: { overrides: await loadKinshipOverrides(payload) },
  }
}
