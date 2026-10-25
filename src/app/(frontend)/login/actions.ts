'use server'

import { login, logout } from '@payloadcms/next/auth'
import { redirect } from 'next/navigation.js'

import { safeReturnTo } from '@/auth/returnTo'
import config from '@/payload.config'

export async function passwordLogin(formData: FormData) {
  const email = String(formData.get('email') ?? '')
  const password = String(formData.get('password') ?? '')
  const returnTo = safeReturnTo(String(formData.get('redirect') ?? ''))

  let error: 'pending' | 'invalid' | undefined
  try {
    await login({ collection: 'users', config, email, password })
  } catch (e) {
    error = e instanceof Error && e.message.includes('ACCESS_PENDING') ? 'pending' : 'invalid'
  }
  // redirect() throws, so it must stay outside the try.
  if (error) redirect(`/login?error=${error}&redirect=${encodeURIComponent(returnTo)}`)
  redirect(returnTo)
}

export async function signOut() {
  await logout({ config })
  redirect('/login')
}
