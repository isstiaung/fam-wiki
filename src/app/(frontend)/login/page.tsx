import './login.css'

import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'
import React from 'react'

import { isActive } from '@/access'
import { googleEnabled } from '@/auth/google'
import { safeReturnTo } from '@/auth/returnTo'
import config from '@/payload.config'
import { passwordLoginAllowed } from '@/auth/passwordLogin'
import { BrandMark } from '../shell/AppFrame'
import { passwordLogin } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('account.login')
  return { title: t('metaTitle') }
}

// The browser bar matches this page's grey background, not the wiki's white.
export const viewport: Viewport = { themeColor: '#f5f6f8' }

/** The ?error= codes this page explains; the text is the message key of the same name. */
const MESSAGES = {
  pending: 'pending',
  failed: 'error',
  invalid: 'error',
} as const satisfies Record<string, 'pending' | 'error'>
const isMessage = (code: unknown): code is keyof typeof MESSAGES =>
  typeof code === 'string' && Object.hasOwn(MESSAGES, code)

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const params = await searchParams
  const t = await getTranslations('account.login')
  const returnTo = safeReturnTo(typeof params.redirect === 'string' ? params.redirect : undefined)
  const code = params.error
  const message = isMessage(code) ? { text: t(code), kind: MESSAGES[code] } : undefined

  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (isActive(user)) redirect(returnTo)

  const google = googleEnabled()
  const passwordAllowed = passwordLoginAllowed()

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          <BrandMark />
          <h1>{t('siteName')}</h1>
        </div>
        <p className="login-lede">{t('lede')}</p>
        {message && <p className={`notice ${message.kind}`}>{message.text}</p>}

        {google && (
          // A plain link, not next/link: the OAuth endpoint redirects to Google.
          <a className="button login-google" href={`/auth/google?redirect=${encodeURIComponent(returnTo)}`}>
            {t('continueWithGoogle')}
          </a>
        )}

        {passwordAllowed && (
          <form action={passwordLogin} className="login-form">
            {google && <div className="login-divider">{t('orWithPassword')}</div>}
            <input type="hidden" name="redirect" value={returnTo} />
            <label>
              {t('email')}
              <input name="email" type="email" autoComplete="email" required />
            </label>
            <label>
              {t('password')}
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <button type="submit" className="button">
              {t('signIn')}
            </button>
          </form>
        )}

        <p className="login-foot">{t('foot')}</p>
      </div>
    </main>
  )
}
