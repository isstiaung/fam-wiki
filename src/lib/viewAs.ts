import { safeReturnTo } from '@/auth/returnTo'
import type { Viewer } from '@/lib/viewer'

// "View as a member": an admin checks what relatives will see before inviting
// them. A view-only switch, applied in one place (requireViewer).

/** Remembers, for an admin, that pages should render as a member sees them. */
export const VIEW_AS_COOKIE = 'fw_view_as'

/** Any member (seeing the family from the admin's own place in it), or one relative. */
export interface ViewAs {
  personId?: string
}

export const viewAsValue = (viewAs: ViewAs) => (viewAs.personId ? `person:${viewAs.personId}` : 'member')

export function parseViewAs(value: string | undefined): ViewAs | undefined {
  if (value === 'member') return {}
  const match = /^person:(\d+)$/.exec(value ?? '')
  return match ? { personId: match[1] } : undefined
}

/**
 * The account id pages see while viewing as a member. No account has it, so
 * nobody's pending drafts show as "yours", the admin's included: the page is
 * what a relative who hasn't submitted anything sees.
 */
export const PREVIEW_USER_ID = 0

/**
 * The same viewer, seen as a member: the neutral view, no pending drafts, no
 * admin links, and kinship from the chosen relative (or the admin's own place
 * in the tree). Only for rendering pages: server actions refuse to run while
 * it's on (requireViewer), and the API never sees it.
 */
export function asMember(viewer: Viewer, viewAs: ViewAs, name?: string): Viewer {
  const personId = viewAs.personId ?? viewer.personId
  return {
    ...viewer,
    role: 'member',
    user: {
      ...viewer.user,
      id: PREVIEW_USER_ID,
      role: 'member',
      name: name ?? viewer.user.name,
      person: personId ? Number(personId) : null,
      requestedPerson: null,
    },
    personId,
    viewingAs: { personId: viewAs.personId, name },
  }
}

/** Marks a page as reached because a write was refused while viewing as a member. */
export const VIEW_ONLY_PARAM = 'viewOnly'

/**
 * Where a refused server action goes: back to the page it was sent from (a
 * same-site path only), flagged so the banner can say nothing was saved.
 */
export function viewOnlyRedirect(referer: string | null, fallback: string): string {
  let from = safeReturnTo(fallback)
  try {
    const url = new URL(referer ?? '')
    from = safeReturnTo(url.pathname + url.search)
  } catch {
    // No usable referer: use the fallback.
  }
  const url = new URL(from, 'http://family.invalid')
  url.searchParams.set(VIEW_ONLY_PARAM, '1')
  return url.pathname + url.search
}

/** `path` without the view-only flag, for going back to it in the admin view. */
export function withoutViewOnly(path: string): string {
  const url = new URL(safeReturnTo(path), 'http://family.invalid')
  url.searchParams.delete(VIEW_ONLY_PARAM)
  return url.pathname + url.search + url.hash
}
