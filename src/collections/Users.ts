import { randomBytes } from 'node:crypto'

import {
  APIError,
  Forbidden,
  type CollectionBeforeChangeHook,
  type CollectionBeforeLoginHook,
  type CollectionBeforeOperationHook,
  type CollectionConfig,
} from 'payload'

import { adminOnly, adminOnlyField, isActive, isAdmin, selfOrAdmin } from '@/access'
import { secureCookies } from '@/auth/cookies'
import { ACCESS_PENDING, googleVerifiedEmail } from '@/auth/google'
import { passwordLoginAllowed } from '@/auth/passwordLogin'
import { blockDeleteWhileReferenced } from '@/hooks/guardDelete'
import { ACCOUNT } from '@/lib/accounts'

/** What a sign-up nobody vouches for is told (Payload's first-register endpoint, or code that forgot `trustedSetup`). */
const NO_SIGN_UP =
  'Accounts are made by signing in with Google or by an admin’s invitation, not by signing up. ' +
  'For the first admin, set BOOTSTRAP_ADMIN_EMAIL and sign in with Google (locally: pnpm seed, or pnpm family admin <email>).'

/** The email allowed to become the first admin (set before the first sign-in). */
const isBootstrapAdmin = (email: unknown) => {
  const allowed = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()
  return Boolean(allowed) && typeof email === 'string' && email.trim().toLowerCase() === allowed
}

/**
 * Leave nothing on an account that whoever held it before could use: the
 * password becomes one nobody knows (a random hash, which no password
 * matches), and its sessions, password-reset token and lock-out go.
 */
function forgetCredentials(data: Record<string, unknown>) {
  data.salt = randomBytes(32).toString('hex')
  data.hash = randomBytes(32).toString('hex')
  data.sessions = []
  data.resetPasswordToken = null
  data.resetPasswordExpiration = null
  data.loginAttempts = 0
  data.lockUntil = null
}

/**
 * Accounts come from two places only: a Google sign-in, or an admin adding
 * the email (an invitation). Accounts an admin creates start active.
 * Accounts a Google sign-in creates are access requests: pending members,
 * whatever role or status the request asked for. The one exception is
 * BOOTSTRAP_ADMIN_EMAIL signing in with Google, which becomes an active
 * admin: being the first to sign up must never be enough, or whoever finds a
 * fresh deploy first would own it. Server-side setup (seed, tests, a
 * restore) opts out with `context.trustedSetup`.
 *
 * Anything else is refused, and no account is made: that is Payload's
 * first-register endpoint, open to anyone while a site has no accounts. It
 * used to leave a pending member behind (the sign-in that follows the create
 * is refused, but D1 has no transaction to undo the create with), holding a
 * password its sender chose. For the owner's email, that account was then
 * promoted at the owner's first Google sign-in, password and all.
 *
 * A Google sign-in is recognised by what our own callback noted on the
 * request (googleVerifiedEmail), never by the data: a sign-up with a
 * password mustn't claim the bootstrap email (knowing the owner's address
 * isn't proof of owning it), and the plugin gives Google accounts a password
 * too. And a Google sign-in is never an invitation, even when it finishes in
 * a browser where an admin is signed in: the admin didn't add that person.
 */
const defaultStatus: CollectionBeforeChangeHook = ({ data, operation, originalDoc, req }) => {
  const google = googleVerifiedEmail(req)
  const sameEmail = (email: unknown) => typeof email === 'string' && email.trim().toLowerCase() === google
  if (operation === 'update') {
    // The sign-in callback updating the account Google has just verified.
    if (google && sameEmail(originalDoc?.email) && (data.email === undefined || sameEmail(data.email))) {
      // The owner's account exists but can't get in (an earlier sign-in, or a
      // restore, left it a pending member): signing in with Google promotes it.
      // Only from pending, so an owner another admin made a member stays one.
      const pendingOwner = isBootstrapAdmin(google) && originalDoc?.status === 'pending'
      if (pendingOwner) {
        data.role = 'admin'
        data.status = 'active'
      }
      // The first time Google vouches for an account that already existed (and
      // whenever it is promoted), nothing set on it before counts any more: it
      // may not have been this person who set it. Later sign-ins by the same
      // Google account (`sub`) leave the password and other sessions alone.
      if (pendingOwner || !originalDoc?.sub || originalDoc.sub !== data.sub) forgetCredentials(data)
    }
    return data
  }
  if (operation !== 'create') return data
  if (google) {
    const owner = sameEmail(data.email) && isBootstrapAdmin(google)
    data.role = owner ? 'admin' : 'member'
    data.status = owner ? 'active' : 'pending'
  } else if (isAdmin(req.user) || req.context.trustedSetup) {
    data.status ??= 'active'
  } else {
    throw new APIError(NO_SIGN_UP, 403)
  }
  return data
}

/**
 * Removing an account (ACCOUNT's `remove`: active back to pending) signs it
 * out everywhere, and so does taking admin away: the session token says
 * "admin" (`role` is in it), and a session nobody can use is simpler to
 * reason about than one that every check must remember to refuse. The checks
 * stay (isActive, on every request) for a session that outlives this.
 */
const endSessions: CollectionBeforeChangeHook = ({ data, operation, originalDoc }) => {
  if (operation !== 'update' || !originalDoc) return data
  const removed = isActive(originalDoc) && data.status === ACCOUNT.events.remove.to
  const demoted = originalDoc.role === 'admin' && data.role !== undefined && data.role !== 'admin'
  if (removed || demoted) data.sessions = []
  return data
}

/** Password sign-in is off in production (see passwordLoginAllowed). */
const blockPasswordLogin: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if ((operation === 'login' || operation === 'forgotPassword') && !passwordLoginAllowed()) {
    throw new Forbidden(req.t)
  }
  return args
}

/** A pending account's session, if it still has one, can't be kept alive: no new token for it. */
const blockPendingRefresh: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'refresh' && req.user && !isActive(req.user)) throw new Forbidden(req.t)
  return args
}

const blockPending: CollectionBeforeLoginHook = ({ user }) => {
  if (!isActive(user)) {
    throw new APIError(`${ACCESS_PENDING}: an admin hasn't approved this account yet.`, 403)
  }
  return user
}

export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'name', 'status', 'role', 'person'],
    description:
      'To invite someone, add a user with their Google email. People who sign in uninvited appear here as pending.',
  },
  auth: {
    // The session cookie: https only on the live site (Payload's default is not), never readable
    // by scripts (Payload always sets HttpOnly), and not sent with other sites' requests except a
    // plain link here (Lax, Payload's default, said out loud; Google's redirect back needs it).
    cookies: { secure: secureCookies(), sameSite: 'Lax' },
  },
  access: {
    admin: ({ req: { user } }) => isAdmin(user),
    read: selfOrAdmin,
    create: adminOnly,
    update: selfOrAdmin,
    delete: adminOnly,
  },
  hooks: {
    beforeOperation: [blockPasswordLogin, blockPendingRefresh],
    beforeChange: [defaultStatus, endSessions],
    beforeLogin: [blockPending],
    // Keep their comments attributed: set the account to pending instead.
    beforeDelete: [
      blockDeleteWhileReferenced([
        { collection: 'comments', where: (id) => ({ author: { equals: id } }), what: 'comments' },
        {
          collection: 'discussion-messages',
          where: (id) => ({ author: { equals: id } }),
          what: 'discussion messages',
        },
      ]),
    ],
  },
  fields: [
    {
      // Replaces Payload's default auth email field so only admins can change
      // it: Google sign-in matches accounts by email, so it is the identity.
      name: 'email',
      type: 'email',
      required: true,
      unique: true,
      index: true,
      access: { update: adminOnlyField },
    },
    {
      // Shown beside what they post. It comes from Google at each sign-in; an account can update
      // itself through the API (selfOrAdmin), and that must not be a way to post under another name.
      name: 'name',
      type: 'text',
      admin: { description: 'From their Google account.' },
      access: { update: adminOnlyField },
    },
    {
      // Google's account id. Declared here rather than left to the OAuth plugin
      // so the schema (and migrations) don't depend on whether Google is configured.
      name: 'sub',
      type: 'text',
      index: true,
      admin: { hidden: true },
      access: { update: () => false },
    },
    {
      name: 'status',
      type: 'select',
      index: true,
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Pending approval', value: 'pending' },
      ],
      access: { create: adminOnlyField, update: adminOnlyField },
      // States and moves: ACCOUNT in src/lib/accounts.ts. No default on purpose (a DEFAULT would
      // rebuild the table on D1): the defaultStatus hook sets it, and a missing one counts as active.
      admin: { description: 'Pending accounts are access requests and cannot sign in.' },
    },
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'member',
      saveToJWT: true,
      options: [
        { label: 'Admin', value: 'admin' },
        { label: 'Member', value: 'member' },
      ],
      access: { create: adminOnlyField, update: adminOnlyField },
    },
    {
      name: 'person',
      type: 'relationship',
      relationTo: 'people',
      admin: { description: '"This is me" — who this account is in the family tree.' },
      access: { update: adminOnlyField },
    },
    {
      name: 'requestedPerson',
      type: 'relationship',
      relationTo: 'people',
      admin: {
        description:
          'Who they say they are, waiting for an admin to confirm (see the review queue).',
      },
      // Set by "This is me" (claimPerson), which checks who is asked for; not through the API.
      access: { update: adminOnlyField },
    },
    {
      name: 'kinshipLanguage',
      type: 'select',
      defaultValue: 'en',
      options: [
        { label: 'English', value: 'en' },
        { label: 'தமிழ் (Tamil)', value: 'ta' },
        { label: 'తెలుగు (Telugu)', value: 'te' },
        { label: 'हिन्दी (Hindi)', value: 'hi' },
      ],
      admin: { description: 'Language for "how you’re related" labels.' },
    },
  ],
}
