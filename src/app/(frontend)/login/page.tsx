import './login.css'

import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload } from 'payload'
import React from 'react'

import { googleEnabled } from '@/auth/google'
import { safeReturnTo } from '@/auth/returnTo'
import config from '@/payload.config'
import { BrandMark } from '../shell/AppFrame'
import { passwordLogin } from './actions'

export const metadata = { title: 'Sign in' }

const MESSAGES: Record<string, { text: string; kind: 'pending' | 'error' }> = {
  pending: {
    text: 'Thanks! Your request has been sent to the family admins. You can sign in once they approve it.',
    kind: 'pending',
  },
  failed: { text: 'Signing in with Google didn’t work. Please try again.', kind: 'error' },
  invalid: { text: 'That email and password didn’t match.', kind: 'error' },
}

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const params = await searchParams
  const returnTo = safeReturnTo(typeof params.redirect === 'string' ? params.redirect : undefined)
  const message = typeof params.error === 'string' ? MESSAGES[params.error] : undefined

  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (user && user.status !== 'pending') redirect(returnTo)

  const google = googleEnabled()
  const passwordAllowed = !google || process.env.NODE_ENV !== 'production'

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          <BrandMark />
          <h1>Family Wiki</h1>
        </div>
        <p className="login-lede">Our family’s people, stories and photos, in one place. Sign in to read and add to it.</p>
        {message && <p className={`notice ${message.kind}`}>{message.text}</p>}

        {google && (
          // A plain link, not next/link: the OAuth endpoint redirects to Google.
          <a className="button login-google" href={`/auth/google?redirect=${encodeURIComponent(returnTo)}`}>
            Continue with Google
          </a>
        )}

        {passwordAllowed && (
          <form action={passwordLogin} className="login-form">
            {google && <div className="login-divider">or with a password (dev only)</div>}
            <input type="hidden" name="redirect" value={returnTo} />
            <label>
              Email
              <input name="email" type="email" autoComplete="email" required />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <button type="submit" className="button">
              Sign in
            </button>
          </form>
        )}

        <p className="login-foot">
          This wiki is private to the family. A family admin lets each new person in.
        </p>
      </div>
    </main>
  )
}
