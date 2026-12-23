/**
 * Seeds the local dev database with the sample family and two dev accounts.
 * Run with: pnpm seed
 *
 * Other datasets, for stress-testing the UI (each into its own database, see
 * LOCAL_STATE_PATH in the README):
 *   pnpm seed worst   the worst realistic family (worstFamily.ts)
 *   pnpm seed empty   the dev accounts and nobody else
 *   pnpm seed many    1,000 people (manyFamily.ts)
 * (A word, not a --flag: `payload run` drops flags before the script sees them.)
 *
 * Refuses to run in production, or into your family wiki's folder (guard.ts),
 * and skips if people already exist.
 */
import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import { getPayload, type Payload } from 'payload'

import config from '@/payload.config'
import type { FuzzyDate } from '@/lib/family/types'
import { saveDraft } from '@/lib/moderation'
import { createPhoto, photoChangeSet } from '@/lib/photos'
import { seedRefusal } from './guard'
import type { User } from '@/payload-types'
import { circlePng } from './images'
import { manyFamily } from './manyFamily'
import {
  sampleArticles,
  sampleDate,
  sampleEntries,
  samplePartnerships,
  samplePeople,
  sampleParents,
  type SamplePerson,
} from './sampleFamily'
import {
  WORST_ARCHIVE_PHOTOS,
  worstAccounts,
  worstArticles,
  worstDrafts,
  worstEntries,
  worstParents,
  worstPartnerships,
  worstPeople,
  worstPhotos,
} from './worstFamily'

// Dev-only accounts. Arjun is an admin; Priya (his sister) is a regular member.
const DEV_USERS = [
  { email: 'admin@family.local', password: 'family', name: 'Arjun', role: 'admin', person: 'arjun', kinshipLanguage: 'ta' },
  { email: 'member@family.local', password: 'member', name: 'Priya', role: 'member', person: 'priya', kinshipLanguage: 'en' },
] as const

const DATASETS = ['sample', 'worst', 'empty', 'many'] as const
type Dataset = (typeof DATASETS)[number]
const dataset = (process.argv[2] ?? 'sample') as Dataset
if (!DATASETS.includes(dataset)) {
  throw new Error(`Unknown dataset "${dataset}". Use one of: ${DATASETS.join(', ')}.`)
}

if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed in production.')
}
// Never put the made-up family into your real family's database (pnpm family).
if (process.env.FAMILY_WIKI) {
  throw new Error('Refusing to seed your family wiki: the sample family only belongs in the test site.')
}
// Nor by pointing LOCAL_STATE_PATH at its folder, which FAMILY_WIKI doesn't cover.
const refused = seedRefusal(process.env.LOCAL_STATE_PATH)
if (refused) throw new Error(refused)

const payload = await getPayload({ config })

const { totalDocs } = await payload.count({ collection: 'people' })
if (totalDocs > 0) {
  payload.logger.info(`Skipping seed: ${totalDocs} people already exist.`)
  process.exit(0)
}

type Family = {
  people: SamplePerson[]
  parents: { parents: string[]; children: string[]; kind?: 'biological' | 'adoptive' | 'step' | 'guardian' }[]
  partnerships: { a: string; b: string; endReason?: 'death' | 'divorce' | 'separation'; start?: string }[]
}

const ids = new Map<string, number>()
const id = (key: string) => {
  const value = ids.get(key)
  if (value === undefined) throw new Error(`Unknown person key: ${key}`)
  return value
}

async function seedFamily({ people, parents, partnerships }: Family) {
  for (const p of people) {
    const doc = await payload.create({
      collection: 'people',
      data: {
        givenName: p.givenName,
        familyName: p.familyName,
        displayName: p.displayName,
        gender: p.gender,
        isLiving: p.isLiving ?? true,
        isPlaceholder: p.isPlaceholder,
        birthOrder: p.birthOrder,
        birth: p.born ? sampleDate(p.born) : undefined,
        death: p.died ? sampleDate(p.died) : undefined,
        nicknames: p.nicknames?.map((name) => ({ name })),
        nativePlace: p.nativePlace,
        currentLocation: p.currentLocation,
        placesLived: p.placesLived,
        occupation: p.occupation,
        education: p.education,
        phone: p.phone,
        email: p.email,
        address: p.address,
        _status: 'published',
      },
    })
    ids.set(p.key, doc.id)
  }
  for (const { parents: of, children, kind = 'biological' } of parents) {
    for (const parent of of) {
      for (const child of children) {
        await payload.create({
          collection: 'parent-links',
          data: { parent: id(parent), child: id(child), kind, _status: 'published' },
        })
      }
    }
  }
  for (const { a, b, endReason, start } of partnerships) {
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
}

type Account = {
  email: string
  password: string
  name?: string
  role: 'admin' | 'member'
  person?: string
  requestedPerson?: string
  kinshipLanguage: 'ta' | 'te' | 'hi' | 'en'
}

async function seedAccounts(accounts: readonly Account[]) {
  const users: User[] = []
  for (const { email, password, name, role, person, requestedPerson, kinshipLanguage } of accounts) {
    const data = {
      name: name ?? null,
      role,
      status: 'active' as const,
      person: person ? id(person) : null,
      requestedPerson: requestedPerson ? id(requestedPerson) : null,
      kinshipLanguage,
    }
    const existing = await payload.find({
      collection: 'users',
      where: { email: { equals: email } },
      limit: 1,
    })
    users.push(
      existing.docs[0]
        ? await payload.update({ collection: 'users', id: existing.docs[0].id, data })
        : await payload.create({ collection: 'users', data: { ...data, email, password }, context: { trustedSetup: true } }),
    )
  }
  return users
}

async function seedArticles(articles: { person: string; markdown: string }[], submittedBy: number) {
  const editorConfig = await editorConfigFactory.default({ config: await config })
  for (const { person, markdown } of articles) {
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
}

async function seedEntries(
  entries: { type: 'memory' | 'news'; title?: string; body: string; subjects: string[]; source?: string; when?: FuzzyDate }[],
  submittedBy: number,
) {
  const created = []
  for (const { type, title, body, subjects, source, when } of entries) {
    created.push(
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
      }),
    )
  }
  return created
}

const png = (payload: Payload, user: User, name: string, [width, height]: [number, number], hue: number) => {
  const data = circlePng(width, height, [40 + hue, 90, 160 - hue], [230, 200 - hue, 120 + hue])
  return payload.create({
    collection: 'media',
    data: { uploadedBy: user.id, alt: '' },
    file: { data, mimetype: 'image/png', name, size: data.length },
  })
}

async function seedWorst() {
  await seedFamily({ people: worstPeople, parents: worstParents, partnerships: worstPartnerships })
  const users = await seedAccounts(worstAccounts)
  const account = (key: (typeof worstAccounts)[number]['key']) => users[worstAccounts.findIndex((a) => a.key === key)]
  const admin = account('admin')

  await seedArticles(worstArticles, admin.id)
  const entries = await seedEntries(worstEntries, admin.id)
  for (const [i, { comments = [] }] of worstEntries.entries()) {
    let parent: number | undefined
    for (const [author, body] of comments) {
      // The first comment starts the thread; the rest reply to it.
      const comment = await payload.create({
        collection: 'comments',
        data: { entry: entries[i].id, author: account(author).id, body, parent },
      })
      parent ??= comment.id
    }
  }
  // One message on the talk page.
  await payload.create({
    collection: 'discussion-messages',
    data: { person: id('vssl'), author: account('member').id, body: 'Who has the photos from the 2012 wedding?' },
  })

  for (const [i, photo] of worstPhotos.entries()) {
    const media = await png(payload, admin, photo.name, photo.size, i * 30)
    await payload.create({
      collection: 'entries',
      data: {
        type: 'photo',
        media: [media.id],
        subjects: photo.subjects.map(id),
        body: photo.caption,
        place: photo.place,
        occurredOn: photo.when,
        submittedBy: admin.id,
        _status: 'published',
      },
    })
    for (const key of photo.profileOf ?? []) {
      await payload.update({ collection: 'people', id: id(key), data: { photo: media.id, submittedBy: admin.id, _status: 'published' } })
    }
  }
  // The scanned archive: one small picture, tagged on many entries.
  const archive = await png(payload, admin, 'scan.png', [400, 300], 60)
  for (let i = 0; i < WORST_ARCHIVE_PHOTOS - 1; i++) {
    await payload.create({
      collection: 'entries',
      data: {
        type: 'photo',
        media: [archive.id],
        subjects: [id('krs')],
        occurredOn: { value: String(1900 + (i % 60)), precision: 'year', circa: i % 3 === 0 },
        submittedBy: admin.id,
        _status: 'published',
      },
    })
  }

  // The review queue, from the member with the long email.
  const member = account('longEmail')
  for (const name of worstDrafts.newPeople) {
    await saveDraft(payload, 'people', member, { givenName: name, gender: 'unknown' })
  }
  for (const [key, occupation] of worstDrafts.edits) {
    await saveDraft(payload, 'people', member, { occupation }, id(key))
  }
  for (const [title, subjects] of worstDrafts.memories) {
    await saveDraft(payload, 'entries', member, {
      type: 'memory',
      title: title || undefined,
      body: 'Sent from WhatsApp.',
      subjects: subjects.map(id),
    })
  }
  const changeSet = photoChangeSet(member.id, 'worst-case-batch-0001')
  for (let i = 0; i < worstDrafts.photoBatch; i++) {
    const media = await png(payload, member, `WhatsApp Image 2024-01-14 at 18.30.${String(i).padStart(2, '0')}.png`, [480, 640], i * 5)
    await createPhoto(payload, member, media.id, changeSet)
  }

  payload.logger.info(
    `Seeded the worst case: ${worstPeople.length} people, ${WORST_ARCHIVE_PHOTOS + worstPhotos.length - 1} photos and a review queue. Sign in as admin@family.local / family or member@family.local / member.`,
  )
}

async function seedSample() {
  await seedFamily({ people: samplePeople, parents: sampleParents, partnerships: samplePartnerships })
  const users = await seedAccounts(DEV_USERS)
  // A few articles and posts so the main page and person pages have something
  // to show. Published directly, credited to the dev admin.
  const submittedBy = users[0].id
  await seedArticles(sampleArticles, submittedBy)
  await seedEntries(sampleEntries, submittedBy)
  payload.logger.info(
    `Seeded ${samplePeople.length} people, ${sampleArticles.length} articles and ${sampleEntries.length} posts. Sign in as ${DEV_USERS.map((u) => `${u.email} / ${u.password}`).join(' or ')}.`,
  )
}

switch (dataset) {
  case 'sample':
    await seedSample()
    break
  case 'worst':
    await seedWorst()
    break
  case 'empty':
    // Nobody in the tree; the accounts aren't linked to anyone yet.
    await seedAccounts(DEV_USERS.map(({ person: _, ...account }) => account))
    payload.logger.info('Seeded the dev accounts and nobody else.')
    break
  case 'many': {
    const family = manyFamily()
    await seedFamily(family)
    // Somewhere in the middle generations, so the tree has relatives in every direction.
    await seedAccounts(DEV_USERS.map((account, i) => ({ ...account, person: i ? 'p502' : 'p501' })))
    payload.logger.info(`Seeded ${family.people.length} people.`)
    break
  }
}
process.exit(0)
