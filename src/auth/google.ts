import { OAuth2Plugin } from 'payload-oauth2'

import { RETURN_TO_COOKIE, readCookie, safeReturnTo } from './returnTo'

export const ACCESS_PENDING = 'ACCESS_PENDING'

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
export const googleOAuth = (serverURL: string) =>
  OAuth2Plugin({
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
    getUserInfo: async (accessToken) => {
      const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!response.ok) throw new Error(`Google userinfo failed: ${response.status}`)
      const info = (await response.json()) as GoogleUserInfo
      if (!info.email || !info.email_verified || !info.sub) {
        throw new Error('Google account has no verified email')
      }
      // The plugin writes whatever we return onto the user on every sign-in,
      // so return only identity fields — never role or status.
      return { email: info.email.toLowerCase(), sub: info.sub, name: info.name ?? '' }
    },
    successRedirect: (req) => safeReturnTo(readCookie(req.headers.get('cookie'), RETURN_TO_COOKIE)),
    failureRedirect: (_req, error) => {
      const pending = error instanceof Error && error.message.includes(ACCESS_PENDING)
      return `/login?error=${pending ? 'pending' : 'failed'}`
    },
  })
