import { OAuth2Plugin } from 'payload-oauth2'

import { RETURN_TO_COOKIE, readCookie, safeReturnTo } from './returnTo'

export const ACCESS_PENDING = 'ACCESS_PENDING'

/**
 * Where the sign-in callback notes, on its own request, the email Google
 * has just verified (`req.context`, which only server code can write: no
 * request body, header or query reaches it). The Users hooks read it to tell
 * a Google sign-in from every other way an account is created or changed.
 */
const VERIFIED_BY_GOOGLE = 'googleVerifiedEmail'

/** The email Google verified in this request's sign-in, lower-case, or undefined outside the callback. */
export const googleVerifiedEmail = (req: { context?: Record<string, unknown> }): string | undefined => {
  const email = req.context?.[VERIFIED_BY_GOOGLE]
  return typeof email === 'string' && email ? email : undefined
}

export const googleEnabled = () =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)

interface GoogleUserInfo {
  sub?: string
  email?: string
  email_verified?: boolean
  name?: string
}

/**
 * Google sign-in. Accounts are matched by email, so inviting someone means an
 * admin creates a user with their email. An unknown Google account is created
 * as a pending user (see Users hooks), which doubles as an access request, and
 * can't sign in until an admin activates it.
 */
export const googleOAuth = (serverURL: string) => OAuth2Plugin(googleOptions(serverURL))

/** The plugin's options, apart so the sign-in callback can be tested without Google (tests/e2e/googleSignIn.e2e.spec.ts). */
export const googleOptions = (serverURL: string): Parameters<typeof OAuth2Plugin>[0] =>
  ({
    enabled: googleEnabled(),
    strategyName: 'google',
    useEmailAsIdentity: true,
    onUserNotFoundBehavior: 'create',
    serverURL,
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    authorizePath: '/oauth/google',
    callbackPath: '/oauth/google/callback',
    providerAuthorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    scopes: ['openid', 'email', 'profile'],
    prompt: 'select_account',
    // The plugin doesn't verify `state`; PKCE binds the code exchange to the
    // browser that started sign-in, which closes the login-CSRF gap.
    pkceEnabled: true,
    getUserInfo: async (accessToken, req) => {
      const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!response.ok) throw new Error(`Google userinfo failed: ${response.status}`)
      const info = (await response.json()) as GoogleUserInfo
      if (!info.email || !info.email_verified || !info.sub) {
        throw new Error('Google account has no verified email')
      }
      const email = info.email.toLowerCase()
      // For the Users hooks: the plugin then creates or updates the account
      // with this same request. (It gives new accounts a random password, so
      // "has no password" can't be what marks a Google sign-in.)
      req.context = { ...req.context, [VERIFIED_BY_GOOGLE]: email }
      // The plugin writes whatever we return onto the user on every sign-in,
      // so return only identity fields — never role or status.
      return { email, sub: info.sub, name: info.name ?? '' }
    },
    successRedirect: (req) => safeReturnTo(readCookie(req.headers.get('cookie'), RETURN_TO_COOKIE)),
    failureRedirect: (req, error) => {
      const pending = error instanceof Error && error.message.includes(ACCESS_PENDING)
      // The plugin catches every error on its way here, and the page only says
      // "didn't work". Without this line a failed sign-in leaves no trace of
      // why. (A pending account is an answer, not a failure: its row is the record.)
      if (!pending) {
        req.payload.logger.error(`Google sign-in failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      return `/login?error=${pending ? 'pending' : 'failed'}`
    },
  })
