import { NextResponse, type NextRequest } from 'next/server.js'

import { RETURN_TO_COOKIE, safeReturnTo } from '@/auth/returnTo'

/** Remembers where to return after sign-in, then hands off to the OAuth plugin. */
export function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get('redirect'))
  const response = NextResponse.redirect(new URL('/api/users/oauth/google', request.url))
  response.cookies.set(RETURN_TO_COOKIE, returnTo, {
    httpOnly: true,
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: 10 * 60,
  })
  return response
}
