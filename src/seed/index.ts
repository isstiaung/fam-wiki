/**
 * Seeds the local dev database with the sample family and two dev accounts.
 * Run with: pnpm seed
 *
 * Refuses to run in production and skips if people already exist.
 */
import { getPayload } from 'payload'

import config from '@/payload.config'
import { samplePartnerships, samplePeople, sampleParents } from './sampleFamily'

// Dev-only accounts. Arjun is an admin; Priya (his sister) is a regular member.
const DEV_USERS = [
  { email: 'admin@family.local', password: 'family', name: 'Arjun', role: 'admin', person: 'arjun', kinshipLanguage: 'ta' },
  { email: 'member@family.local', password: 'member', name: 'Priya', role: 'member', person: 'priya', kinshipLanguage: 'en' },
] as const

if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed in production.')
}

const payload = await getPayload({ config })

const { totalDocs } = await payload.count({ collection: 'people' })
if (totalDocs > 0) {
  payload.logger.info(`Skipping seed: ${totalDocs} people already exist.`)
  process.exit(0)
}

const ids = new Map<string, number>()
for (const p of samplePeople) {
  const doc = await payload.create({
    collection: 'people',
    data: {
      givenName: p.givenName,
      gender: p.gender,
      isLiving: p.isLiving ?? true,
      birth: p.born ? { value: String(p.born), precision: 'year' } : undefined,
      nicknames: p.nicknames?.map((name) => ({ name })),
      _status: 'published',
    },
  })
  ids.set(p.key, doc.id)
}

const id = (key: string) => {
  const value = ids.get(key)
  if (value === undefined) throw new Error(`Unknown person key: ${key}`)
  return value
}

for (const { parents, children, kind = 'biological' } of sampleParents) {
  for (const parent of parents) {
    for (const child of children) {
      await payload.create({
        collection: 'parent-links',
        data: { parent: id(parent), child: id(child), kind, _status: 'published' },
      })
    }
  }
}

for (const { a, b, endReason } of samplePartnerships) {
  await payload.create({
    collection: 'partnerships',
    data: { personA: id(a), personB: id(b), endReason, _status: 'published' },
  })
}

for (const { email, password, name, role, person, kinshipLanguage } of DEV_USERS) {
  const data = { name, role, status: 'active' as const, person: id(person), kinshipLanguage }
  const existing = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    limit: 1,
  })
  if (existing.docs[0]) {
    await payload.update({ collection: 'users', id: existing.docs[0].id, data })
  } else {
    await payload.create({ collection: 'users', data: { ...data, email, password } })
  }
}

payload.logger.info(
  `Seeded ${samplePeople.length} people. Sign in as ${DEV_USERS.map((u) => `${u.email} / ${u.password}`).join(' or ')}.`,
)
process.exit(0)
