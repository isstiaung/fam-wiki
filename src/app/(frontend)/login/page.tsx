import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload } from 'payload'
import React from 'react'

import { googleEnabled } from '@/auth/google'
import { safeReturnTo } from '@/auth/returnTo'
import config from '@/payload.config'
import { passwordLogin } from './actions'

const MESSAGES: Record<string, string> = {
  pending:
    'Thanks! Your request has been sent to the family admins. You can sign in once they approve it.',
  failed: 'Signing in with Google didn’t work. Please try again.',
  invalid: 'That email and password didn’t match.',
}

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const params = await searchParams
  const returnTo = safeReturnTo(typeof params.redirect === 'string' ? params.redirect : undefined)
  const error = typeof params.error === 'string' ? MESSAGES[params.error] : undefined

  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (user && user.status !== 'pending') redirect(returnTo)

  const google = googleEnabled()
  const passwordAllowed = !google || process.env.NODE_ENV !== 'production'

  return (
    <>
      <h1>Family Wiki</h1>
      <p className="muted">Sign in to see and add to the family’s stories.</p>
      {error && <p className="notice">{error}</p>}

      {google && (
        <p>
          {/* A plain link, not next/link: the OAuth endpoint redirects to Google. */}
          <a className="button" href={`/auth/google?redirect=${encodeURIComponent(returnTo)}`}>
            Continue with Google
          </a>
        </p>
      )}

      {passwordAllowed && (
        <form action={passwordLogin} className="stack">
          <h2>{google ? 'Or with a password (dev)' : 'Sign in'}</h2>
          <input type="hidden" name="redirect" value={returnTo} />
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button type="submit">Sign in</button>
        </form>
      )}
    </>
  )
}
