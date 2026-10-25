import { NextResponse, type NextRequest } from 'next/server.js'
import { getPayload } from 'payload'

import { isActive } from '@/access'
import { loadPeopleIndex } from '@/lib/family/load'
import config from '@/payload.config'

/** "Random person": a different page each time. Signed-in members only. */
export async function GET(request: NextRequest) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  const to = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.url), 307)
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
  if (!isActive(user)) return to('/login?redirect=%2Frandom')

  const people = [...(await loadPeopleIndex(payload)).values()]
  if (!people.length) return to('/people')
  const person = people[Math.floor(Math.random() * people.length)]
  return to(`/p/${person.slug}`)
}
