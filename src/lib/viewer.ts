import { cookies, headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload, type Payload } from 'payload'

import { isActive } from '@/access'
import { loadKinshipOverrides, refId } from '@/lib/family/load'
import type { KinshipOptions } from '@/lib/family/kinship'
import { LANGUAGES, type Language } from '@/lib/family/kinship/terms'
import type { ViewerRole } from '@/lib/family/types'
import { asMember, parseViewAs, VIEW_AS_COOKIE, viewOnlyRedirect } from '@/lib/viewAs'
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
  /**
   * Set while an admin is viewing the wiki as a member (src/lib/viewAs.ts):
   * the page is rendered for that member, and this says so.
   */
  viewingAs?: { personId?: string; name?: string }
}

/**
 * The signed-in viewer, or a redirect to sign in. `lang` (from the query
 * string) overrides the saved kinship language for quick switching.
 *
 * This is also the one place "view as a member" applies, and only for an
 * admin. Pages then render as that member would see them. Server actions
 * (which call this too) refuse to run while it's on: their form was the
 * member's, so running it with the admin's rights would do something other
 * than the page said, and nothing may be done as someone else. Route
 * handlers and Payload's API don't come through here and always see the
 * real account.
 */
export async function requireViewer(returnTo: string, lang?: string): Promise<Viewer> {
  const payload = await getPayload({ config })
  const requestHeaders = await headers()
  const { user } = await payload.auth({ headers: requestHeaders })
  if (!user) redirect(`/login?redirect=${encodeURIComponent(returnTo)}`)
  // Normally stopped at sign-in; this covers an account set back to pending mid-session.
  if (!isActive(user)) redirect('/login?error=pending')

  const saved = (user.kinshipLanguage ?? 'en') as Language
  const viewer: Viewer = {
    payload,
    user,
    role: user.role === 'admin' ? 'admin' : 'member',
    personId: refId(user.person),
    language: (LANGUAGES as readonly string[]).includes(lang ?? '') ? (lang as Language) : saved,
    kinship: { overrides: await loadKinshipOverrides(payload) },
  }
  if (viewer.role !== 'admin') return viewer

  const viewAs = parseViewAs((await cookies()).get(VIEW_AS_COOKIE)?.value)
  if (!viewAs) return viewer
  // Next marks a server action's request with this header.
  if (requestHeaders.get('next-action')) redirect(viewOnlyRedirect(requestHeaders.get('referer'), returnTo))

  if (!viewAs.personId) return asMember(viewer, viewAs)
  const [person, account] = await Promise.all([
    payload.find({
      collection: 'people',
      where: { and: [{ id: { equals: viewAs.personId } }, { _status: { equals: 'published' } }] },
      limit: 1,
      depth: 0,
      select: { displayName: true },
    }),
    payload.find({
      collection: 'users',
      where: { person: { equals: viewAs.personId } },
      limit: 1,
      depth: 0,
      select: { kinshipLanguage: true },
    }),
  ])
  // Someone no longer in the tree: fall back to any member.
  if (!person.docs.length) return asMember(viewer, {})
  // Their relationship words in their own language, if they have an account and no ?lang= is given.
  const theirs = account.docs[0]?.kinshipLanguage as Language | undefined
  const language = lang && viewer.language === lang ? viewer.language : (theirs ?? viewer.language)
  return asMember({ ...viewer, language }, viewAs, person.docs[0].displayName ?? undefined)
}
