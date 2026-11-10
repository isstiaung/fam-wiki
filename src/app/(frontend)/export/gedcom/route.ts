import type { NextRequest } from 'next/server.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isActive, isAdmin } from '@/access'
import { buildGedcom, loadGedcomTree } from '@/lib/gedcom/export'
import config from '@/payload.config'

/**
 * The published tree as a GEDCOM file, for other family tree apps. Members
 * get the neutral view; living people are names and family links only,
 * unless an admin asks for their details with `?living=1`.
 */
export async function GET(request: NextRequest) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!isActive(user)) {
    const t = await getTranslations('lib')
    return new Response(t('uploads.signIn'), { status: 401 })
  }
  const admin = isAdmin(user)
  const tree = await loadGedcomTree(payload, admin ? 'admin' : 'member')
  const text = buildGedcom(tree, {
    labelKinds: admin,
    livingDetails: admin && request.nextUrl.searchParams.get('living') === '1',
  })
  return new Response(text, {
    headers: {
      'Content-Type': 'text/vnd.familysearch.gedcom; charset=utf-8',
      'Content-Disposition': `attachment; filename="family-tree-${new Date().toISOString().slice(0, 10)}.ged"`,
      'Cache-Control': 'no-store',
    },
  })
}
