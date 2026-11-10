'use server'

import { login, logout } from '@payloadcms/next/auth'
import { cookies } from 'next/headers.js'
import { redirect } from 'next/navigation.js'

import { safeReturnTo } from '@/auth/returnTo'
import { VIEW_AS_COOKIE } from '@/lib/viewAs'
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
  // A preview left on by whoever used this browser before doesn't carry over.
  ;(await cookies()).delete(VIEW_AS_COOKIE)
  redirect(returnTo)
}

export async function signOut() {
  await logout({ config })
  ;(await cookies()).delete(VIEW_AS_COOKIE)
  redirect('/login')
}
