import { headers } from 'next/headers.js'
import { NextResponse } from 'next/server.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isActive } from '@/access'
import { formatLifespan } from '@/lib/family/format'
import { loadPeopleIndex, refId } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import type { Viewer } from '@/lib/viewer'
import { loadKinshipOverrides } from '@/lib/family/load'
import config from '@/payload.config'
import type { Language } from '@/lib/family/kinship/terms'

export interface DirectoryPerson {
  slug: string
  name: string
  nicknames: string[]
  lifespan?: string
  label?: string
}

/** Everyone in the tree, for quick search (⌘K) and @-mentions. Signed-in only. */
export async function GET() {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!isActive(user)) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 })

  const viewer: Viewer = {
    payload,
    user,
    role: user.role === 'admin' ? 'admin' : 'member',
    personId: refId(user.person),
    language: (user.kinshipLanguage ?? 'en') as Language,
    kinship: { overrides: await loadKinshipOverrides(payload) },
  }
  const [index, graph] = await Promise.all([loadPeopleIndex(payload), viewerGraph(viewer)])
  const tLib = await getTranslations('lib')
  const labels = shortLabels(viewer, graph, index.keys(), tLib)

  const people: DirectoryPerson[] = [...index.values()].map((p) => ({
    slug: p.slug,
    name: p.displayName,
    nicknames: p.nicknames,
    lifespan: formatLifespan(p.birth, p.death, p.isLiving, tLib),
    label: labels.get(p.id),
  }))
  return NextResponse.json({ people }, { headers: { 'Cache-Control': 'private, max-age=60' } })
}
