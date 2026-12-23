import type { Payload, Where } from 'payload'

import { toFuzzyDate, type PersonSummary } from '@/lib/family/load'
import type { FuzzyDate } from '@/lib/family/types'
import type { LibTranslator } from '@/lib/translator'
import { chunks } from '@/lib/chunks'
import { mergeLogs } from '@/lib/merge/apply'
import { notMerged, notRestored } from '@/lib/moderation'
import { excerpt, type EditorState } from '@/lib/wikiLinks'
import type { Entry, Media, Person, User } from '@/payload-types'

const published = { _status: { equals: 'published' } } as const
const timeZone = () => process.env.DISPLAY_TIMEZONE || 'Asia/Kolkata'

/** Today's date parts in the family's time zone. */
export function familyToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return { year: get('year'), month: get('month'), day: get('day') }
}

/* ---------- On this day ---------- */

export interface Occasion {
  month: number
  day: number
  /** 0 = today, 1 = tomorrow… */
  inDays: number
  kind: 'birthday' | 'remembrance' | 'anniversary'
  people: { name: string; slug: string }[]
  /** Age, years since passing, or years married, if the year is known. */
  years?: number
}

const dayParts = (d: FuzzyDate | null) => {
  if (!d || d.precision !== 'day' || d.circa) return undefined
  const [year, month, day] = d.value.split('-').map(Number)
  return { year, month, day }
}

/** Birthdays, remembrance days and anniversaries in the next `days` days (exact dates only). */
export async function onThisDay(
  payload: Payload,
  index: Map<string, PersonSummary>,
  days = 7,
  now = new Date(),
): Promise<Occasion[]> {
  const today = familyToday(now)
  const base = Date.UTC(today.year, today.month - 1, today.day)
  const upcoming = new Map<string, number>()
  for (let i = 0; i < days; i++) {
    const d = new Date(base + i * 86_400_000)
    upcoming.set(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`, i)
  }
  const occasions: Occasion[] = []
  const add = (date: ReturnType<typeof dayParts>, kind: Occasion['kind'], people: Occasion['people']) => {
    if (!date) return
    const inDays = upcoming.get(`${date.month}-${date.day}`)
    if (inDays === undefined) return
    const thisYear = new Date(base + inDays * 86_400_000).getUTCFullYear()
    occasions.push({ month: date.month, day: date.day, inDays, kind, people, years: thisYear - date.year })
  }

  for (const p of index.values()) {
    const person = [{ name: p.displayName, slug: p.slug }]
    if (p.isLiving) add(dayParts(p.birth), 'birthday', person)
    add(dayParts(p.death), 'remembrance', person)
  }

  const partnerships = await payload.find({
    collection: 'partnerships',
    where: { and: [published, { 'start.precision': { equals: 'day' } }] },
    pagination: false,
    depth: 0,
  })
  for (const p of partnerships.docs) {
    // Anniversaries are for marriages still going (which also keeps divorces,
    // hidden from members, off the main page).
    if (p.endReason) continue
    const a = index.get(String(p.personA))
    const b = index.get(String(p.personB))
    if (!a || !b) continue
    // A marriage is rarely recorded as "ended by death": when one of them has died, the day
    // isn't one to announce to the other. (Their remembrance day is listed on its own.)
    if (!a.isLiving || !b.isLiving) continue
    add(dayParts(toFuzzyDate(p.start)), 'anniversary', [
      { name: a.displayName, slug: a.slug },
      { name: b.displayName, slug: b.slug },
    ])
  }

  return occasions.sort((x, y) => x.inDays - y.inDays)
}

/* ---------- Featured person ---------- */

export interface Featured {
  person: PersonSummary
  excerpt?: string
}

/** One person a day, chosen from those with an article (or anyone, if none yet). */
export async function featuredPerson(
  payload: Payload,
  index: Map<string, PersonSummary>,
  now = new Date(),
): Promise<Featured | undefined> {
  const articles = await payload.find({
    collection: 'articles',
    where: published,
    pagination: false,
    depth: 0,
    select: { person: true, body: true },
  })
  const withArticle = articles.docs
    .map((a) => ({ person: index.get(String(a.person)), body: a.body as unknown as EditorState | null }))
    .filter((a): a is { person: PersonSummary; body: EditorState | null } => Boolean(a.person))
    .sort((a, b) => a.person.id.localeCompare(b.person.id))
  const pool = withArticle.length ? withArticle : [...index.values()].map((person) => ({ person, body: null as EditorState | null }))
  if (!pool.length) return undefined
  const { year, month, day } = familyToday(now)
  const pick = pool[(year * 372 + month * 31 + day) % pool.length]
  return { person: pick.person, excerpt: excerpt(pick.body) }
}

/* ---------- From the archives ---------- */

export interface ArchiveItem {
  entry: Pick<Entry, 'id' | 'title' | 'body'>
  photoUrl?: string
  /** The photo's size, so the page keeps its space before it loads. */
  photoSize?: { width: number; height: number }
  person?: { name: string; slug: string }
  when?: FuzzyDate | null
}

const sizeOf = (m: Media | undefined) => (m?.width && m.height ? { width: m.width, height: m.height } : undefined)

/** A random published memory, preferring ones with a photo. */
export async function fromTheArchives(payload: Payload): Promise<ArchiveItem | undefined> {
  const memories = await payload.find({
    collection: 'entries',
    where: { and: [published, { type: { equals: 'memory' } }] },
    pagination: false,
    depth: 1,
  })
  if (!memories.docs.length) return undefined
  const photoMedia = (e: Entry) =>
    (e.media ?? []).find((m): m is Media => typeof m === 'object' && m.kind === 'photo' && Boolean(m.url))
  const photoOf = (e: Entry) => photoMedia(e)?.url ?? undefined
  const withPhoto = memories.docs.filter(photoOf)
  const pool = withPhoto.length ? withPhoto : memories.docs
  const e = pool[Math.floor(Math.random() * pool.length)]
  const subject = (e.subjects ?? []).find((s): s is Person => typeof s === 'object')
  return {
    entry: { id: e.id, title: e.title, body: e.body },
    photoUrl: photoOf(e),
    photoSize: sizeOf(photoMedia(e)),
    person: subject ? { name: subject.displayName ?? '?', slug: subject.slug ?? '' } : undefined,
    when: toFuzzyDate(e.occurredOn),
  }
}

/* ---------- Recent changes ---------- */

export interface Change {
  id: string
  what: string
  href: string
  by: string
  at: string
  /** For a batch of people added together: some of their names. */
  detail?: string
}

const userName = (user: unknown) =>
  user && typeof user === 'object' && (user as User).name ? (user as User).name! : undefined

const parentId = (parent: unknown) =>
  String(parent && typeof parent === 'object' ? (parent as { id: number }).id : parent)

type VersionCollection = 'people' | 'articles' | 'entries'

/** Ids of the versions that first published each record (so later ones are edits). */
async function firstPublished(payload: Payload, collection: VersionCollection, parents: string[]) {
  const first = new Map<string, string>()
  for (const part of chunks(parents)) {
    const { docs } = await payload.findVersions({
      collection,
      where: { and: [{ parent: { in: part } }, { 'version._status': { equals: 'published' } }] },
      sort: 'createdAt',
      pagination: false,
      depth: 0,
    })
    for (const v of docs) if (!first.has(parentId(v.parent))) first.set(parentId(v.parent), String(v.id))
  }
  return new Set(first.values())
}

/** Several people added by the same person within this window are shown as one change. */
const BATCH_WINDOW = 10 * 60_000

/**
 * What was published lately: people, articles, news and memories. Members
 * don't see relationship changes here (they could reveal hidden ones).
 */
export async function recentChanges(payload: Payload, t: LibTranslator, limit = 12): Promise<Change[]> {
  const name = (user: unknown) => userName(user) ?? t('changes.someone')
  // Restores after a rejected edit aren't changes anyone made; what a merge
  // of two people moved shows as the merge itself (below).
  const where: Where = { and: [{ 'version._status': { equals: 'published' } }, notRestored, notMerged] }
  // People are fetched generously so a big import collapses into one row
  // rather than crowding out everything else.
  // Photos likewise: a scanned album arrives a few hundred at a time.
  const [people, articles, entries, photos] = await Promise.all([
    payload.findVersions({ collection: 'people', where, sort: '-createdAt', limit: limit + 200, depth: 1 }),
    payload.findVersions({ collection: 'articles', where, sort: '-createdAt', limit, depth: 1 }),
    payload.findVersions({
      collection: 'entries',
      where: { and: [where, { 'version.type': { not_equals: 'photo' } }] },
      sort: '-createdAt',
      limit,
      depth: 1,
    }),
    payload.findVersions({
      collection: 'entries',
      where: { and: [where, { 'version.type': { equals: 'photo' } }] },
      sort: '-createdAt',
      limit: limit + 300,
      depth: 1,
    }),
  ])
  const parents = (docs: { parent: unknown }[]) => [...new Set(docs.map((v) => parentId(v.parent)))]
  const [newPeople, newArticles, newEntries] = await Promise.all([
    firstPublished(payload, 'people', parents(people.docs)),
    firstPublished(payload, 'articles', parents(articles.docs)),
    firstPublished(payload, 'entries', parents(entries.docs)),
  ])

  const personChanges: (Change & { added: boolean; person: Person; parent: string })[] = people.docs.map((v) => {
    const p = v.version as unknown as Person
    const added = newPeople.has(String(v.id))
    return {
      id: `people-${v.id}`,
      what: t(added ? 'changes.addedPerson' : 'changes.updatedPerson', { name: p.displayName ?? '?' }),
      href: `/p/${p.slug}`,
      by: name(p.submittedBy),
      at: v.createdAt,
      added,
      person: p,
      parent: parentId(v.parent),
    }
  })

  // Collapse runs by the same person: additions (an import, or the seed), or
  // several edits in a row to the same relative.
  const collapsed: Change[] = []
  for (let i = 0; i < personChanges.length; ) {
    const head = personChanges[i]
    const sameRun = (c: (typeof personChanges)[number]) =>
      c.by === head.by &&
      Date.parse(head.at) - Date.parse(c.at) < BATCH_WINDOW &&
      (head.added ? c.added : !c.added && c.parent === head.parent)
    let j = i + 1
    while (j < personChanges.length && sameRun(personChanges[j])) j++
    const run = personChanges.slice(i, j)
    if (!head.added && run.length > 1) {
      collapsed.push({
        id: head.id,
        what: t('changes.updatedPersonEdits', { name: head.person.displayName ?? '?', count: run.length }),
        href: head.href,
        by: head.by,
        at: head.at,
      })
    } else if (run.length >= 3) {
      // Oldest first reads like the order they were added in.
      const names = run.map((c) => c.person.displayName).reverse()
      const shown = names.slice(0, 4).join(t('changes.nameSeparator'))
      collapsed.push({
        id: head.id,
        what: t('changes.addedPeople', { count: run.length }),
        href: '/people',
        by: head.by,
        at: head.at,
        detail: names.length > 4 ? t('changes.namesAndMore', { names: shown, more: names.length - 4 }) : shown,
      })
    } else {
      collapsed.push(...run.map(({ added: _added, person: _person, parent: _parent, ...change }) => change))
    }
    i = j
  }

  // Photos published by the same person close together read as one change.
  const photoRuns: Change[] = []
  for (let i = 0; i < photos.docs.length; ) {
    const head = photos.docs[i]
    const by = name((head.version as unknown as Entry).submittedBy)
    let j = i + 1
    while (
      j < photos.docs.length &&
      name((photos.docs[j].version as unknown as Entry).submittedBy) === by &&
      Date.parse(head.createdAt) - Date.parse(photos.docs[j].createdAt) < BATCH_WINDOW
    ) {
      j++
    }
    const run = photos.docs.slice(i, j)
    const names = [
      ...new Set(
        run.flatMap((v) =>
          ((v.version as unknown as Entry).subjects ?? []).flatMap((s) =>
            typeof s === 'object' && s.displayName ? [s.displayName] : [],
          ),
        ),
      ),
    ]
    const shown = names.slice(0, 4).join(t('changes.nameSeparator'))
    photoRuns.push({
      id: `photos-${head.id}`,
      what: t('changes.photos', { count: new Set(run.map((v) => parentId(v.parent))).size }),
      href: run.length === 1 ? `/photos/${parentId(head.parent)}` : '/photos',
      by,
      at: head.createdAt,
      detail: names.length
        ? names.length > 4
          ? t('changes.namesAndMore', { names: shown, more: names.length - 4 })
          : shown
        : undefined,
    })
    i = j
  }

  const changes: Change[] = [
    ...collapsed,
    ...photoRuns,
    ...articles.docs.flatMap((v) => {
      const a = v.version as unknown as { person?: Person | number; submittedBy?: unknown }
      const person = typeof a.person === 'object' ? a.person : undefined
      if (!person) return []
      return [
        {
          id: `articles-${v.id}`,
          what: t(newArticles.has(String(v.id)) ? 'changes.startedArticle' : 'changes.editedArticle', {
            name: person.displayName ?? '?',
          }),
          href: `/p/${person.slug}`,
          by: name(a.submittedBy),
          at: v.createdAt,
        },
      ]
    }),
    ...entries.docs.flatMap((v) => {
      const e = v.version as unknown as Entry
      const subject = (e.subjects ?? []).find((s): s is Person => typeof s === 'object')
      if (!subject) return []
      const memory = e.type === 'memory'
      const key = newEntries.has(String(v.id))
        ? memory ? 'changes.sharedMemory' : 'changes.sharedNews'
        : memory ? 'changes.editedMemory' : 'changes.editedNews'
      return [
        {
          id: `entries-${v.id}`,
          what: t(key, { name: subject.displayName ?? '?', hasTitle: e.title ? 'yes' : 'no', title: e.title ?? '' }),
          href: `/p/${subject.slug}#entry-${parentId(v.parent)}`,
          by: name(e.submittedBy),
          at: v.createdAt,
        },
      ]
    }),
    // Merges of two people, and their undoing, each as one change by the admin.
    // Not one still running or stopped part-way (MERGE in src/lib/merge/apply.ts): it isn't a merge yet.
    ...(await mergeLogs(payload)).filter((log) => log.status !== 'running').slice(0, limit).flatMap((log) => {
      const names = { removed: log.removed.name, kept: log.kept.name }
      const merged = { id: `merge-${log.id}`, what: t('changes.merged', names), href: `/p/${log.kept.slug}`, by: log.by.name, at: log.at }
      if (!log.undone) return [merged]
      const { at, by, slug } = log.undone
      return [merged, { id: `unmerge-${log.id}`, what: t('changes.unmerged', names), href: `/p/${slug}`, by: by.name, at }]
    }),
  ]
  return changes.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
}
