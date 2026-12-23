import type { Access, FieldAccess } from 'payload'

import type { User } from '@/payload-types'

/**
 * A signed-in account that hasn't been set back to pending. Setting an
 * account to pending is how admins remove someone, so it must cut off access
 * immediately — not just in the pages, but for any token they still hold.
 * The one check for it everywhere (sign-in, pages, routes, access rules);
 * the account states are declared in src/lib/accounts.ts (ACCOUNT).
 */
export const isActive = (user: unknown): user is User =>
  Boolean(user) && (user as User).status !== 'pending'

export const isAdmin = (user: unknown): boolean => isActive(user) && user.role === 'admin'

export const authenticated: Access = ({ req: { user } }) => isActive(user)

/**
 * Direct writes through the REST API and admin panel are for admins only.
 * Members submit through the app's own server actions, which always save
 * drafts so nothing goes live without an admin publishing it.
 */
export const adminOnly: Access = ({ req: { user } }) => isAdmin(user)

export const adminOnlyField: FieldAccess = ({ req: { user } }) => isAdmin(user)

/** Admins see every account; others only their own. */
export const selfOrAdmin: Access = ({ req: { user } }) =>
  isAdmin(user) ? true : isActive(user) ? { id: { equals: user.id } } : false
