/**
 * Seeds the local dev database with the sample family and two dev accounts.
 * Run with: pnpm seed
 *
 * Refuses to run in production and skips if people already exist.
 */
import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import { getPayload } from 'payload'

import config from '@/payload.config'
import {
  sampleArticles,
  sampleDate,
  sampleEntries,
  samplePartnerships,
  samplePeople,
  sampleParents,
} from './sampleFamily'

// Dev-only accounts. Arjun is an admin; Priya (his sister) is a regular member.
const DEV_USERS = [
  { email: 'admin@family.local', password: 'family', name: 'Arjun', role: 'admin', person: 'arjun', kinshipLanguage: 'ta' },
  { email: 'member@family.local', password: 'member', name: 'Priya', role: 'member', person: 'priya', kinshipLanguage: 'en' },
] as const

if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed in production.')
}
// Never put the made-up family into your real family's database (pnpm family).
if (process.env.FAMILY_WIKI) {
  throw new Error('Refusing to seed your family wiki: the sample family only belongs in the test site.')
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
      birth: p.born ? sampleDate(p.born) : undefined,
      death: p.died ? sampleDate(p.died) : undefined,
      nicknames: p.nicknames?.map((name) => ({ name })),
      nativePlace: p.nativePlace,
      currentLocation: p.currentLocation,
      occupation: p.occupation,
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

for (const { a, b, endReason, start } of samplePartnerships) {
  await payload.create({
    collection: 'partnerships',
    data: {
      personA: id(a),
      personB: id(b),
      endReason,
      start: start ? sampleDate(start) : undefined,
      _status: 'published',
    },
  })
}

const userIds = new Map<string, number>()
for (const { email, password, name, role, person, kinshipLanguage } of DEV_USERS) {
  const data = { name, role, status: 'active' as const, person: id(person), kinshipLanguage }
  const existing = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    limit: 1,
  })
  const user = existing.docs[0]
    ? await payload.update({ collection: 'users', id: existing.docs[0].id, data })
    : await payload.create({ collection: 'users', data: { ...data, email, password }, context: { trustedSetup: true } })
  userIds.set(role, user.id)
}

// A few articles and posts so the main page and person pages have something
// to show. Published directly, credited to the dev admin.
const submittedBy = userIds.get('admin')
const editorConfig = await editorConfigFactory.default({ config: await config })
for (const { person, markdown } of sampleArticles) {
  await payload.create({
    collection: 'articles',
    data: {
      person: id(person),
      body: convertMarkdownToLexical({ editorConfig, markdown }),
      submittedBy,
      _status: 'published',
    },
  })
}
for (const { type, title, body, subjects, source, when } of sampleEntries) {
  await payload.create({
    collection: 'entries',
    data: {
      type,
      title,
      body,
      subjects: subjects.map(id),
      sourcePerson: source ? id(source) : undefined,
      occurredOn: when,
      submittedBy,
      _status: 'published',
    },
  })
}

payload.logger.info(
  `Seeded ${samplePeople.length} people, ${sampleArticles.length} articles and ${sampleEntries.length} posts. Sign in as ${DEV_USERS.map((u) => `${u.email} / ${u.password}`).join(' or ')}.`,
)
process.exit(0)
